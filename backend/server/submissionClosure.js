const MESSAGE='Assignment submissions are closed for this class. Your work cannot be submitted. Please contact your teacher.';
const fail=(message,status=403)=>Object.assign(Error(message),{status});
function createSubmissionClosure(pool){
 let ready;
 const ensure=()=>ready||(ready=pool.query(`CREATE TABLE IF NOT EXISTS class_submission_closure(course_id INTEGER PRIMARY KEY REFERENCES courses(id),closed BOOLEAN NOT NULL DEFAULT FALSE,closes_at TIMESTAMPTZ,updated_by INTEGER NOT NULL REFERENCES users(id),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()); CREATE TABLE IF NOT EXISTS class_submission_gates(course_id INTEGER NOT NULL REFERENCES courses(id),scope TEXT NOT NULL CHECK(scope IN ('master','cohort')),closed BOOLEAN NOT NULL DEFAULT FALSE,closes_at TIMESTAMPTZ,updated_by INTEGER NOT NULL REFERENCES users(id),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(course_id,scope)); INSERT INTO class_submission_gates SELECT old.course_id,CASE WHEN c.master_course_id IS NULL THEN 'master' ELSE 'cohort' END,old.closed,old.closes_at,old.updated_by,old.updated_at FROM class_submission_closure old JOIN courses c ON c.id=old.course_id ON CONFLICT DO NOTHING; CREATE TABLE IF NOT EXISTS class_submission_closure_audit(id BIGSERIAL PRIMARY KEY,course_id INTEGER NOT NULL REFERENCES courses(id),closed BOOLEAN NOT NULL,closes_at TIMESTAMPTZ,changed_by INTEGER NOT NULL REFERENCES users(id),changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()); ALTER TABLE class_submission_closure_audit ADD COLUMN IF NOT EXISTS scope TEXT NOT NULL DEFAULT 'master';`).catch(e=>{ready=null;throw e}));
 async function access(id,user){
  if(!Number.isSafeInteger(id)||id<=0)throw fail('Choose a valid class.',400);
  const r=await pool.query(`SELECT c.id,c.title,c.master_course_id FROM courses c WHERE c.id=$1
   AND (c.school_id IS NULL OR c.school_id IS NOT DISTINCT FROM (SELECT NULLIF(to_jsonb(u)->>'school_id','')::INTEGER FROM users u WHERE u.id=$2))
   AND ($3='admin' OR c.teacher_id=$2 OR EXISTS(SELECT 1 FROM course_teachers ct WHERE ct.course_id IN(c.id,COALESCE(c.master_course_id,c.id)) AND ct.teacher_id=$2)
   OR EXISTS(SELECT 1 FROM courses m WHERE m.id=c.master_course_id AND m.teacher_id=$2))`,[id,user.id,user.role]);
  if(!r.rows.length)throw fail('This class is unavailable to your account.');return r.rows[0];
 }
 function scopeValue(scope){if(!['master','cohort'].includes(scope))throw fail('Choose Master Class or cohort.',400);return scope;}
 async function status(id,user,scope='cohort'){
  scopeValue(scope);await ensure();const c=await access(id,user);
  if(scope==='master'&&c.master_course_id)throw fail('Use the Master Class workspace to change all cohorts.',400);
  const rows=(await pool.query('SELECT *, (closed OR closes_at<=NOW()) AS effective_closed FROM class_submission_gates WHERE course_id=ANY($1::INTEGER[])',[[c.id,c.master_course_id].filter(Boolean)])).rows;
  const own=rows.find(r=>r.course_id===c.id&&r.scope===scope)||{closed:false,closes_at:null};
  const master=scope==='cohort'?rows.find(r=>r.course_id===(c.master_course_id||c.id)&&r.scope==='master')||null:null;
  return {course:c,scope,own,master,effective_closed:!!(own.effective_closed||master?.effective_closed)};
 }
 async function save(id,user,body){
  const scope=scopeValue(body.scope||'cohort');await ensure();const course=await access(id,user);if(scope==='master'&&course.master_course_id)throw fail('Use the Master Class workspace to change all cohorts.',400);
  if(typeof body.closed!=='boolean')throw fail('Choose open or closed.',400);
  const at=body.closes_at===null?null:body.closes_at;
  if(at!==null&&(typeof at!=='string'||!/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(at)||!Number.isFinite(Date.parse(at))))throw fail('Choose a valid closing time.',400);
  if(body.closed&&at)throw fail('Choose close now or a scheduled closing time.',400);
  const client=await pool.connect();try{await client.query('BEGIN');await client.query('SELECT pg_advisory_xact_lock(72410,$1::INTEGER)',[id]);
   await client.query(`INSERT INTO class_submission_gates(course_id,closed,closes_at,updated_by,scope) VALUES($1,$2,$3,$4,$5) ON CONFLICT(course_id,scope) DO UPDATE SET closed=EXCLUDED.closed,closes_at=EXCLUDED.closes_at,updated_by=EXCLUDED.updated_by,updated_at=NOW()`,[id,body.closed,at,user.id,scope]);
   await client.query('INSERT INTO class_submission_closure_audit(course_id,closed,closes_at,changed_by,scope) VALUES($1,$2,$3,$4,$5)',[id,body.closed,at,user.id,scope]);await client.query('COMMIT');
  }catch(e){await client.query('ROLLBACK');throw e}finally{client.release()}return status(id,user,scope);
 }
 async function check(assignmentId,studentId,client=pool){
  await ensure();
  const ids=(await client.query(`SELECT DISTINCT c.id FROM assignments a JOIN courses owner ON owner.id=a.class_id JOIN courses c ON c.id=owner.id OR c.id=owner.master_course_id OR (c.master_course_id=owner.id AND EXISTS(SELECT 1 FROM class_enrollments ce WHERE ce.class_id=c.id AND ce.student_user_id=$2)) WHERE a.id=$1 AND (a.cohort_id IS NULL OR c.id=a.cohort_id OR c.id=COALESCE(owner.master_course_id,owner.id)) ORDER BY c.id`,[assignmentId,studentId])).rows.map(r=>r.id);
  if(client!==pool)for(const id of ids)await client.query('SELECT pg_advisory_xact_lock_shared(72410,$1::INTEGER)',[id]);
  const blocked=await client.query(`SELECT g.course_id FROM class_submission_gates g JOIN courses c ON c.id=g.course_id
   WHERE g.course_id=ANY($1::INTEGER[]) AND (g.closed OR g.closes_at<=clock_timestamp())
   AND (g.scope='master' AND c.master_course_id IS NULL OR g.scope='cohort' AND EXISTS(SELECT 1 FROM class_enrollments ce WHERE ce.class_id=g.course_id AND ce.student_user_id=$2)) LIMIT 1`,[ids,studentId]);
  if(blocked.rows.length)throw Object.assign(fail(MESSAGE),{code:'CLASS_SUBMISSIONS_CLOSED'});
 }
 return {ensure,status,save,check};
}
function createSubmissionClosureRouter(pool,closure){
 const express=require('express'),{authenticateJWT,requireRole}=require('../middleware/auth');
 const router=express.Router();router.use(authenticateJWT,requireRole('teacher','admin'));
 for(const method of ['get','put'])router[method]('/:classId/submission-closure',async(req,res)=>{try{const id=Number(req.params.classId);res.set('Cache-Control','private, no-store');res.json(await (method==='get'?closure.status(id,req.user,req.query.scope||'cohort'):closure.save(id,req.user,req.body)));}catch(e){console.error('Class submission closure',e.message);res.status(e.status||500).json({error:e.status?e.message:'Unable to update submission settings. Please retry.'})}});
 return router;
}
module.exports={createSubmissionClosure,createSubmissionClosureRouter,MESSAGE};
