const {assignmentMapping,applyAssignmentMapping}=require('../transferAssignmentMapping');
const express = require('express');
const crypto = require('node:crypto');
const { authenticateJWT, requireRole } = require('../../middleware/auth');
const fail = (message, status = 409) => Object.assign(new Error(message), { status });
function ids(body) {
  const values = ['studentId', 'sourceId', 'targetId'].map(key => Number(body[key]));
  if (values.some(n => !Number.isSafeInteger(n) || n < 1) || values[1] === values[2]) throw fail('Choose a student and two different classes.', 400);
  return values;
}
async function ensureTransferAudit(db) {
  await db.query(`CREATE TABLE IF NOT EXISTS student_class_transfers (
    id BIGSERIAL PRIMARY KEY, student_user_id INTEGER NOT NULL REFERENCES users(id),
    source_class_id INTEGER NOT NULL REFERENCES courses(id), target_class_id INTEGER NOT NULL REFERENCES courses(id),
    transferred_by INTEGER NOT NULL REFERENCES users(id), transferred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    snapshot JSONB NOT NULL)`);
}
async function previewTransfer(db, values, mapping = {}) {
  const [studentId, sourceId, targetId] = values;
  const student = (await db.query('SELECT id,name,email,role FROM users WHERE id=$1', [studentId])).rows[0];
  if (!student || student.role !== 'student') throw fail('Student account not found.', 404);
  const courses = (await db.query('SELECT id,title,master_course_id,is_live FROM courses WHERE id=ANY($1::int[]) ORDER BY id', [[sourceId,targetId]])).rows;
  const source = courses.find(c => c.id === sourceId), target = courses.find(c => c.id === targetId);
  if (!source || !target) throw fail('Class not found.', 404);
  if (Number(source.master_course_id || source.id) !== Number(target.master_course_id || target.id)) throw fail('Transfers must be between sections of the same master course. Different courses require assignment mapping.');
  if (!target.is_live) throw fail('The destination class is not live.');
  const enrollment = (await db.query('SELECT class_id FROM class_enrollments WHERE student_user_id=$1 AND class_id=ANY($2::int[]) ORDER BY class_id', [studentId,[sourceId,targetId]])).rows;
  if (!enrollment.some(e => e.class_id === sourceId)) throw fail('Student is no longer enrolled in the source class. Refresh the roster.');
  if (enrollment.some(e => e.class_id === targetId)) throw fail('Student is already enrolled in the destination. Resolve duplicate enrolment first.');
  const blockers = [];
  const assignments = (await db.query('SELECT * FROM assignments WHERE class_id=$2 AND (cohort_id=ANY($1::int[]) OR cohort_id IS NULL) ORDER BY id', [[sourceId,targetId],source.master_course_id||source.id])).rows;
  const assignmentPlan=await assignmentMapping(db,assignments,student,sourceId,targetId,mapping);
  blockers.push(...assignmentPlan.blockers);
  const attendance = (await db.query(`SELECT r.*,s.course_id,TO_CHAR(s.attendance_date,'YYYY-MM-DD') AS attendance_date
    FROM attendance_records r JOIN attendance_sessions s ON s.id=r.attendance_session_id
    WHERE s.course_id=ANY($1::int[]) AND LOWER(BTRIM(r.student_email))=LOWER(BTRIM($2)) ORDER BY s.course_id,s.attendance_date,r.id`, [[sourceId,targetId],student.email])).rows;
  const sourceAttendance = attendance.filter(r => r.course_id === sourceId);
  const targetDates = new Set(attendance.filter(r => r.course_id === targetId).map(r => r.attendance_date));
  if (sourceAttendance.some(r => targetDates.has(r.attendance_date))) blockers.push('Both classes contain attendance for this student on the same date. Resolve those entries before transfer; neither will be overwritten.');
  const comments = (await db.query('SELECT * FROM student_report_comments WHERE student_user_id=$1 AND class_id=ANY($2::int[]) ORDER BY class_id,id', [studentId,[sourceId,targetId]])).rows;
  if (comments.some(r => r.class_id === sourceId) && comments.some(r => r.class_id === targetId)) blockers.push('Both classes contain report comments. Review and reconcile them before transfer.');
  const cardsExist = (await db.query("SELECT to_regclass('public.student_report_cards') AS name")).rows[0].name;
  const reportCards = cardsExist ? (await db.query('SELECT * FROM student_report_cards WHERE student_user_id=$1 AND class_id=ANY($2::int[]) ORDER BY class_id,id',[studentId,[sourceId,targetId]])).rows : [];
  if (reportCards.some(r=>r.class_id===sourceId) && reportCards.some(r=>r.class_id===targetId)) blockers.push('Both classes contain saved report cards. Review them before transfer.');
  const schedules = (await db.query('SELECT * FROM course_schedule_settings WHERE course_id=ANY($1::int[]) ORDER BY course_id', [[sourceId,targetId]])).rows;
  const sourceSemester = schedules.find(s=>s.course_id===sourceId)?.semester;
  const targetSemester = schedules.find(s=>s.course_id===targetId)?.semester;
  if (sourceSemester && targetSemester && sourceSemester!=='unassigned' && targetSemester!=='unassigned' && sourceSemester!==targetSemester) blockers.push('These classes have different semester settings. Correct the schedule before transfer.');
  const sharedSubmissions = Number((await db.query(`SELECT COUNT(*) AS count FROM submissions WHERE assignment_id IN (SELECT id FROM assignments WHERE class_id=$1 AND cohort_id IS NULL)
    AND (student_id=$2 OR (student_id IS NULL AND LOWER(BTRIM(student_email))=LOWER(BTRIM($3))))`,[source.master_course_id||source.id,studentId,student.email])).rows[0].count);
  const snapshot = { student,source,target,enrollment,assignments,attendance,comments,reportCards,schedules,assignmentPlan };
  const token = crypto.createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
  return { assignmentMatches:assignmentPlan.matches,assignmentTargets:assignmentPlan.targets,student,source,target,blockers,token,sharedSubmissions,attendanceCount:sourceAttendance.length,commentCount:comments.filter(r=>r.class_id===sourceId).length,reportCardCount:reportCards.filter(r=>r.class_id===sourceId).length,newClassAssignments:assignments.filter(a=>a.cohort_id===targetId).length,snapshot };
}
async function executeTransfer(db, values, token, adminId, mapping = {}) {
  const [studentId,sourceId,targetId] = values;
  await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[studentId]);
  await db.query('SELECT id FROM courses WHERE id=ANY($1::int[]) ORDER BY id FOR UPDATE',[[sourceId,targetId]]);
  const p = await previewTransfer(db,values,mapping);
  if (p.blockers.length) throw fail(p.blockers.join(' '));
  if (!token || token !== p.token) throw fail('Records changed since the preview. Preview the transfer again.');
  const mappedRecords=await applyAssignmentMapping(db,p.snapshot.assignmentPlan,targetId);
  for (const record of p.snapshot.attendance.filter(r=>r.course_id===sourceId)) {
    // Older school databases do not have a unique course/date constraint.
    // Course locks plus the serializable transfer protect session creation.
    let session = (await db.query(`SELECT id FROM attendance_sessions WHERE course_id=$1 AND attendance_date=$2::date ORDER BY id LIMIT 1 FOR UPDATE`,[targetId,record.attendance_date])).rows[0];
    if (!session) session = (await db.query(`INSERT INTO attendance_sessions(course_id,attendance_date) VALUES($1,$2::date) RETURNING id`,[targetId,record.attendance_date])).rows[0];
    await db.query('UPDATE attendance_records SET attendance_session_id=$1 WHERE id=$2',[session.id,record.id]);
  }
  await db.query('UPDATE student_report_comments SET class_id=$1 WHERE student_user_id=$2 AND class_id=$3',[targetId,studentId,sourceId]);
  // Issued report payloads retain their original course labels; audit snapshot preserves provenance.
  if (p.snapshot.reportCards.length) await db.query('UPDATE student_report_cards SET class_id=$1 WHERE student_user_id=$2 AND class_id=$3',[targetId,studentId,sourceId]);
  await db.query('INSERT INTO class_enrollments(class_id,student_user_id) VALUES($1,$2)',[targetId,studentId]);
  await db.query('DELETE FROM class_enrollments WHERE class_id=$1 AND student_user_id=$2',[sourceId,studentId]);
  const audit = (await db.query(`INSERT INTO student_class_transfers(student_user_id,source_class_id,target_class_id,transferred_by,snapshot)
    VALUES($1,$2,$3,$4,$5::jsonb) RETURNING id`,[studentId,sourceId,targetId,adminId,JSON.stringify(p.snapshot)])).rows[0];
  return { mappedRecords,id:audit.id, message:`${p.student.name || p.student.email} transferred from ${p.source.title} to ${p.target.title}.`,attendanceCount:p.attendanceCount };
}
function createStudentTransferRouter(pool, ensureTables) {
  const router = express.Router();
  router.use(authenticateJWT,requireRole('admin'));
  for (const execute of [false,true]) router.post(execute ? '/' : '/preview',async(req,res)=>{
    let db;
    try {
      const values=ids(req.body);
      await ensureTables(); await ensureTransferAudit(pool);
      db=await pool.connect();
      await db.query(execute ? 'BEGIN ISOLATION LEVEL SERIALIZABLE' : 'BEGIN ISOLATION LEVEL REPEATABLE READ');
      const result=execute ? await executeTransfer(db,values,req.body.token,req.user.id,req.body.mapping) : await previewTransfer(db,values,req.body.mapping);
      await db.query('COMMIT');
      const {snapshot,...publicResult}=result;
      res.json(publicResult);
    } catch(error) {
      if(db)await db.query('ROLLBACK').catch(()=>{});
      console.error('Student class transfer:',error.message);
      res.status(error.status || (['40001','23505'].includes(error.code)?409:500)).json({error:error.status?error.message:['40001','23505'].includes(error.code)?'Records changed during transfer. Preview again; no changes were saved.':'Unable to transfer student. No changes were saved.'});
    } finally {db?.release();}
  });
  return router;
}
module.exports={createStudentTransferRouter,ensureTransferAudit,previewTransfer,executeTransfer,ids};
