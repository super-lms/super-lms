const crypto=require('node:crypto');
const fail=message=>Object.assign(new Error(message),{status:403,code:'ATTEMPTS_EXHAUSTED'});
function parseLimit(value){if(value===null||value===''||value===undefined)return null;const n=Number(value);if(!Number.isInteger(n)||n<1||n>20)throw Object.assign(Error('Attempts must be a whole number from 1 to 20, or Unlimited.'),{status:400});return n;}
function createAssignmentAttempts(pool,ensureAttachments=async()=>{}){
 let ready;
 async function ensure(){if(!ready)ready=(async()=>{await ensureAttachments();await pool.query(`ALTER TABLE assignments ADD COLUMN IF NOT EXISTS max_attempts INTEGER;
 CREATE TABLE IF NOT EXISTS assignment_attempt_overrides(assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,student_id INTEGER NOT NULL REFERENCES users(id),max_attempts INTEGER,updated_by INTEGER NOT NULL REFERENCES users(id),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(assignment_id,student_id));
 CREATE TABLE IF NOT EXISTS assignment_submission_attempts(id BIGSERIAL PRIMARY KEY,assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,student_id INTEGER NOT NULL REFERENCES users(id),attempt_number INTEGER NOT NULL,status TEXT NOT NULL CHECK(status IN('open','submitted')),started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),submitted_at TIMESTAMPTZ,fingerprint TEXT,grade_signature TEXT,snapshot JSONB,UNIQUE(assignment_id,student_id,attempt_number));
 ALTER TABLE assignment_submission_attempts ADD COLUMN IF NOT EXISTS grade_signature TEXT;
 CREATE UNIQUE INDEX IF NOT EXISTS assignment_one_open_attempt ON assignment_submission_attempts(assignment_id,student_id) WHERE status='open';`);})().catch(e=>{ready=null;throw e;});await ready;}
 async function work(db,a,s){
  const row=(await db.query(`SELECT to_jsonb(sub) AS submission,COALESCE((SELECT jsonb_agg(jsonb_build_object('id',f.id,'stored_name',f.stored_name) ORDER BY f.id) FROM submission_attachments f WHERE f.submission_id=sub.id),'[]'::jsonb) AS attachments
   FROM submissions sub JOIN users u ON u.id=$2 WHERE sub.assignment_id=$1 AND (sub.student_id=u.id OR (sub.student_id IS NULL AND LOWER(BTRIM(sub.student_email))=LOWER(BTRIM(u.email)))) ORDER BY sub.id LIMIT 1`,[a,s])).rows[0];
  return row||{submission:null,attachments:[]};
 }
 async function archive(db,a,s,id){
  // Copy BYTEA inside PostgreSQL; whole-class late approval must not load every file into Node.
  await db.query(`UPDATE assignment_submission_attempts attempt SET snapshot=jsonb_build_object('submission',to_jsonb(sub),'attachments',
   COALESCE((SELECT jsonb_agg(to_jsonb(f) ORDER BY f.id) FROM submission_attachments f WHERE f.submission_id=sub.id),'[]'::jsonb))
   FROM submissions sub JOIN users u ON u.id=$2 WHERE attempt.id=$3 AND sub.id=(SELECT x.id FROM submissions x
    WHERE x.assignment_id=$1 AND (x.student_id=u.id OR (x.student_id IS NULL AND LOWER(BTRIM(x.student_email))=LOWER(BTRIM(u.email)))) ORDER BY x.id LIMIT 1)`,[a,s,id]);
 }
 function fingerprint(w){return crypto.createHash('sha256').update(JSON.stringify({content:w.submission?.content||'',attachments:w.attachments.map(f=>[f.id,f.stored_name])})).digest('hex');}
 function hasWork(w){return !!(String(w.submission?.content||'').trim()||w.attachments.length);}
 async function gradeSignature(db,a,s){const row=(await db.query(`SELECT sub.score,sub.grade,sub.feedback,sub.rubric_selection FROM submissions sub JOIN users u ON u.id=$2 WHERE sub.assignment_id=$1 AND (sub.student_id=u.id OR (sub.student_id IS NULL AND LOWER(BTRIM(sub.student_email))=LOWER(BTRIM(u.email)))) ORDER BY sub.id LIMIT 1`,[a,s])).rows[0];return JSON.stringify([row?.score??null,row?.grade||null,row?.feedback||null,row?.rubric_selection||null]);}
 async function state(db,a,s){
  const policy=(await db.query(`SELECT a.max_attempts AS default_limit,o.assignment_id IS NOT NULL AS overridden,o.max_attempts AS override_limit FROM assignments a LEFT JOIN assignment_attempt_overrides o ON o.assignment_id=a.id AND o.student_id=$2 WHERE a.id=$1`,[a,s])).rows[0];
  if(!policy)throw Object.assign(Error('Assignment not found'),{status:404});
  const rows=(await db.query('SELECT id,attempt_number,status,fingerprint,grade_signature FROM assignment_submission_attempts WHERE assignment_id=$1 AND student_id=$2 ORDER BY attempt_number',[a,s])).rows;
  const legacy=!rows.length&&(await db.query(`SELECT EXISTS(SELECT 1 FROM submissions sub JOIN users u ON u.id=$2 WHERE sub.assignment_id=$1 AND (sub.student_id=u.id OR (sub.student_id IS NULL AND LOWER(BTRIM(sub.student_email))=LOWER(BTRIM(u.email)))) AND (NULLIF(BTRIM(sub.content),'') IS NOT NULL OR EXISTS(SELECT 1 FROM submission_attachments f WHERE f.submission_id=sub.id))) AS present`,[a,s])).rows[0].present;
  const used=rows.length||Number(legacy);
  const graded=rows.at(-1)?.status==='open'&&rows.at(-1).grade_signature!==null&&rows.at(-1).grade_signature!==await gradeSignature(db,a,s);
  const active=rows.at(-1)?.status==='open'&&!graded;
  const limit=policy.overridden?policy.override_limit:policy.default_limit;
  return {limit,used,active,overridden:policy.overridden,can_edit:active||limit===null||used<limit,rows,legacy,graded};
 }
 async function begin(db,a,s){
  await db.query('SELECT pg_advisory_xact_lock($1::integer,$2::integer)',[a,s]);
  let st=await state(db,a,s);
  if(st.graded){await complete(db,a,s);st=await state(db,a,s);}
  if(st.legacy){const w=await work(db,a,s);const saved=(await db.query(`INSERT INTO assignment_submission_attempts(assignment_id,student_id,attempt_number,status,submitted_at,fingerprint) VALUES($1,$2,1,'submitted',NOW(),$3) RETURNING id`,[a,s,fingerprint(w)])).rows[0];await archive(db,a,s,saved.id);st=await state(db,a,s);}
  if(st.active)return st.rows.at(-1).id;
  if(!st.can_edit)throw fail('You have used all allowed attempts. Ask your teacher for an extra attempt.');
  return (await db.query("INSERT INTO assignment_submission_attempts(assignment_id,student_id,attempt_number,status,grade_signature) VALUES($1,$2,$3,'open',$4) RETURNING id",[a,s,st.used+1,await gradeSignature(db,a,s)])).rows[0].id;
 }
 async function complete(db,a,s){
  const w=await work(db,a,s);
  const closed=(await db.query("UPDATE assignment_submission_attempts SET status='submitted',submitted_at=NOW(),fingerprint=$3 WHERE assignment_id=$1 AND student_id=$2 AND status='open' RETURNING id",[a,s,fingerprint(w)])).rows;
  for(const row of closed)await archive(db,a,s,row.id);
 }
 async function unchanged(db,a,s,content){
  await db.query('SELECT pg_advisory_xact_lock($1::integer,$2::integer)',[a,s]);
  const st=await state(db,a,s);if(st.active)return false;
  const w=await work(db,a,s);if(!hasWork(w))return false;
  const next={...w,submission:{...w.submission,content}};
  return fingerprint(next)===(st.rows.at(-1)?.fingerprint||fingerprint(w));
 }
 async function publicState(a,s){await ensure();const {rows,legacy,graded,...st}=await state(pool,a,s);return st;}
 return {ensure,state,begin,complete,unchanged,publicState};
}
module.exports={createAssignmentAttempts,parseLimit};
