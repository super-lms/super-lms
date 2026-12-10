const PILOT_CLASS_ID=169;
const CAPS=[100,90,80,70,50,0];
function lateDays(due,received){const day=value=>{const d=new Date(value);if(!Number.isFinite(d.getTime()))throw Error('A valid deadline and submission receipt are required.');return Math.floor((d.getTime()+8*3600000)/86400000);};return Math.max(0,day(received)-day(due));}
function capFor(due,received){const days=lateDays(due,received);return {days_late:days,cap_percent:CAPS[Math.min(days,5)]};}
function createLateMarkPilot(pool){
 let ready;
 async function ensure(){if(!ready)ready=(async()=>{const installed=(await pool.query("SELECT EXISTS(SELECT 1 FROM pg_trigger WHERE tgname='submissions_late_mark_cap' AND tgrelid='submissions'::regclass) AS ready")).rows[0]?.ready;if(installed)return;const db=await pool.connect();try{await db.query('BEGIN');await db.query("SET LOCAL lock_timeout='3s'");
 await db.query(`CREATE TABLE IF NOT EXISTS late_mark_pilots(class_id INTEGER PRIMARY KEY REFERENCES courses(id),enabled BOOLEAN NOT NULL DEFAULT FALSE,enabled_by INTEGER REFERENCES users(id),enabled_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
 CREATE TABLE IF NOT EXISTS late_mark_waivers(assignment_id INTEGER REFERENCES assignments(id),student_id INTEGER REFERENCES users(id),waived BOOLEAN NOT NULL,reason TEXT NOT NULL DEFAULT '',changed_by INTEGER REFERENCES users(id),changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(assignment_id,student_id));
 CREATE TABLE IF NOT EXISTS late_mark_decisions(assignment_id INTEGER REFERENCES assignments(id),student_id INTEGER REFERENCES users(id),class_id INTEGER REFERENCES courses(id),due_at TIMESTAMPTZ NOT NULL,received_at TIMESTAMPTZ NOT NULL,days_late INTEGER NOT NULL,cap_percent NUMERIC NOT NULL,waived BOOLEAN NOT NULL DEFAULT FALSE,waiver_reason TEXT NOT NULL DEFAULT '',decided_by INTEGER REFERENCES users(id),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(assignment_id,student_id));
 CREATE TABLE IF NOT EXISTS late_mark_audit(id BIGSERIAL PRIMARY KEY,assignment_id INTEGER,student_id INTEGER,actor_id INTEGER,action TEXT NOT NULL,details JSONB NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
 ALTER TABLE submissions ADD COLUMN IF NOT EXISTS late_original_score NUMERIC;
 CREATE OR REPLACE FUNCTION enforce_late_mark_cap() RETURNS trigger LANGUAGE plpgsql AS $fn$
 DECLARE d late_mark_decisions%ROWTYPE;raw NUMERIC;sid INTEGER;
 BEGIN
 sid:=NEW.student_id;
 IF sid IS NULL THEN SELECT id INTO sid FROM users WHERE LOWER(BTRIM(email))=LOWER(BTRIM(NEW.student_email)) AND role='student' ORDER BY id LIMIT 1;END IF;
 SELECT * INTO d FROM late_mark_decisions WHERE assignment_id=NEW.assignment_id AND student_id=sid;
 IF NOT FOUND THEN RETURN NEW;END IF;
 IF COALESCE((NEW.rubric_selection->>'excused')::boolean,FALSE) OR NEW.grade='EX' THEN RETURN NEW;END IF;
 raw:=NEW.score;
 IF TG_OP='UPDATE' AND NEW.score IS NOT DISTINCT FROM OLD.score AND OLD.late_original_score IS NOT NULL
 AND (NEW.rubric_selection-'latePenalty') IS NOT DISTINCT FROM (OLD.rubric_selection-'latePenalty') THEN raw:=OLD.late_original_score;END IF;
 NEW.late_original_score:=raw;
 IF raw IS NOT NULL THEN NEW.score:=CASE WHEN d.waived THEN raw ELSE LEAST(raw,d.cap_percent) END;NEW.grade:=NEW.score::text||'%';END IF;
 NEW.rubric_selection:=COALESCE(NEW.rubric_selection,'{}'::jsonb)||jsonb_build_object('latePenalty',jsonb_build_object('originalPercent',raw,'recordedPercent',NEW.score,'capPercent',d.cap_percent,'daysLate',d.days_late,'submittedAt',d.received_at,'dueAt',d.due_at,'waived',d.waived,'waiverReason',d.waiver_reason,'pilotClassId',d.class_id));
 RETURN NEW;END $fn$;
 DO $block$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgname='submissions_late_mark_cap') THEN CREATE TRIGGER submissions_late_mark_cap BEFORE INSERT OR UPDATE OF score,rubric_selection ON submissions FOR EACH ROW EXECUTE FUNCTION enforce_late_mark_cap();END IF;END $block$;`);
 await db.query('COMMIT');}catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}finally{db.release();}})().catch(e=>{ready=null;throw e;});await ready;}
 async function eligible(db,a,s){return (await db.query(`SELECT c.id,c.title,p.enabled,p.enabled_at FROM assignments a JOIN courses c ON c.id=$3 JOIN late_mark_pilots p ON p.class_id=c.id AND p.enabled
 JOIN class_enrollments ce ON ce.class_id=c.id AND ce.student_user_id=$2
 WHERE a.id=$1 AND (to_jsonb(a)->>'created_at')::timestamptz >= TIMESTAMPTZ '2026-12-10 00:00:00+08:00' AND COALESCE(c.master_course_id,c.id)=a.class_id AND (a.cohort_id IS NULL OR a.cohort_id=c.id) AND LOWER(c.title) LIKE '%accounting%11%'`,[a,s,PILOT_CLASS_ID])).rows[0];}
 async function rescore(db,a,s){await db.query(`UPDATE submissions SET score=COALESCE(late_original_score,score) WHERE assignment_id=$1 AND COALESCE((rubric_selection->>'excused')::boolean,FALSE)=FALSE AND grade IS DISTINCT FROM 'EX' AND (student_id=$2 OR (student_id IS NULL AND LOWER(BTRIM(student_email))=(SELECT LOWER(BTRIM(email)) FROM users WHERE id=$2)))`,[a,s]);}
 async function capture(db,a,s,received,due,actor=null){
  if(!due||!received)return;const pilot=await eligible(db,a,s);if(!pilot)return;const calculated=capFor(due,received);
  const waiver=(await db.query('SELECT * FROM late_mark_waivers WHERE assignment_id=$1 AND student_id=$2',[a,s])).rows[0];
  await db.query(`INSERT INTO late_mark_decisions(assignment_id,student_id,class_id,due_at,received_at,days_late,cap_percent,waived,waiver_reason,decided_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
   ON CONFLICT(assignment_id,student_id) DO UPDATE SET due_at=EXCLUDED.due_at,received_at=EXCLUDED.received_at,days_late=EXCLUDED.days_late,cap_percent=EXCLUDED.cap_percent,waived=EXCLUDED.waived,waiver_reason=EXCLUDED.waiver_reason,decided_by=COALESCE(EXCLUDED.decided_by,late_mark_decisions.decided_by),updated_at=NOW()`,[a,s,pilot.id,due,received,calculated.days_late,calculated.cap_percent,waiver?.waived||false,waiver?.reason||'',actor]);
  await db.query("INSERT INTO late_mark_audit(assignment_id,student_id,actor_id,action,details) VALUES($1,$2,$3,'receipt', $4::jsonb)",[a,s,actor,JSON.stringify({due,received,...calculated,waived:waiver?.waived||false})]);await rescore(db,a,s);
 }
 async function setWaiver(db,a,s,waived,reason,actor){if(typeof waived!=='boolean')throw Object.assign(Error('Choose whether to waive the late penalty.'),{status:400});reason=String(reason||'').trim().slice(0,1000);if(waived&&!reason)throw Object.assign(Error('Enter a reason for waiving the late penalty.'),{status:400});
 const pilot=await eligible(db,a,s);const decision=(await db.query('SELECT 1 FROM late_mark_decisions WHERE assignment_id=$1 AND student_id=$2',[a,s])).rows[0];if(!pilot&&!decision)throw Object.assign(Error('This student is not in the Accounting late-mark pilot.'),{status:403});
 await db.query(`INSERT INTO late_mark_waivers(assignment_id,student_id,waived,reason,changed_by) VALUES($1,$2,$3,$4,$5) ON CONFLICT(assignment_id,student_id) DO UPDATE SET waived=EXCLUDED.waived,reason=EXCLUDED.reason,changed_by=EXCLUDED.changed_by,changed_at=NOW()`,[a,s,waived,reason,actor]);
 await db.query('UPDATE late_mark_decisions SET waived=$3,waiver_reason=$4,decided_by=$5,updated_at=NOW() WHERE assignment_id=$1 AND student_id=$2',[a,s,waived,reason,actor]);await rescore(db,a,s);
 await db.query("INSERT INTO late_mark_audit(assignment_id,student_id,actor_id,action,details) VALUES($1,$2,$3,'waiver',$4::jsonb)",[a,s,actor,JSON.stringify({waived,reason})]);
 }
 async function preview(a,s){await ensure();const decision=(await pool.query('SELECT * FROM late_mark_decisions WHERE assignment_id=$1 AND student_id=$2',[a,s])).rows[0];const pilot=await eligible(pool,a,s);if(!pilot&&!decision)return null;
 const held=(await pool.query(`SELECT received_at,due_at FROM assignment_held_work WHERE assignment_id=$1 AND student_id=$2 AND approved_at IS NULL ORDER BY received_at DESC,id DESC LIMIT 1`,[a,s])).rows[0];
 const waiver=(await pool.query('SELECT waived,reason FROM late_mark_waivers WHERE assignment_id=$1 AND student_id=$2',[a,s])).rows[0];
 const receipt=held?{...capFor(held.due_at,held.received_at),received_at:held.received_at,due_at:held.due_at}:decision;
 if(!receipt)return null;
 const mark=(await pool.query('SELECT score,late_original_score FROM submissions WHERE assignment_id=$1 AND student_id=$2 ORDER BY id DESC LIMIT 1',[a,s])).rows[0];
 return {class_id:decision?.class_id||pilot.id,class_title:pilot?.title||'Accounting 11 Grade 12 pilot',schedule:CAPS,accepted:!!decision,...receipt,waived:waiver?.waived??decision?.waived??false,waiver_reason:waiver?.reason??decision?.waiver_reason??'',original_score:mark?.late_original_score??mark?.score??null,recorded_score:mark?.score??null};
 }
 return {ensure,eligible,capture,setWaiver,preview,rescore};
}
module.exports={PILOT_CLASS_ID,CAPS,lateDays,capFor,createLateMarkPilot};
