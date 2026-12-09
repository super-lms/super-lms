const express=require('express');const {authenticateJWT,requireRole}=require('../../middleware/auth');const {parseLimit}=require('../assignmentAttempts');
function createAssignmentAttemptRouter(pool,attempts){
 const router=express.Router();const manage=[authenticateJWT,requireRole('admin','teacher')];
 async function access(req,db=pool){const id=Number(req.params.assignmentId);if(!Number.isSafeInteger(id)||id<1)throw Object.assign(Error('Choose an assignment'),{status:400});
 const a=(await db.query(`SELECT a.* FROM assignments a JOIN courses c ON c.id=a.class_id WHERE a.id=$1 AND ($2='admin' OR a.teacher_id=$3 OR c.teacher_id=$3 OR EXISTS(SELECT 1 FROM course_teachers ct WHERE ct.course_id IN(c.id,COALESCE(c.master_course_id,c.id)) AND ct.teacher_id=$3))`,[id,req.user.role,req.user.id])).rows[0];if(!a)throw Object.assign(Error('Assignment unavailable'),{status:403});return a;}
 router.get('/:assignmentId/attempt-settings',...manage,async(req,res)=>{try{await attempts.ensure();const a=await access(req);const students=(await pool.query(`SELECT DISTINCT u.id,u.name,u.email FROM users u JOIN class_enrollments ce ON ce.student_user_id=u.id JOIN courses c ON c.id=ce.class_id WHERE u.role='student' AND COALESCE(c.master_course_id,c.id)=$1 AND ($2::integer IS NULL OR ce.class_id=$2) ORDER BY u.name,u.email`,[a.class_id,a.cohort_id])).rows;
 const result=[];for(const student of students)result.push({...student,...await attempts.publicState(a.id,student.id)});res.json({max_attempts:a.max_attempts,students:result});}catch(e){res.status(e.status||500).json({error:e.status?e.message:'Could not load attempt settings.'});}});
 router.post('/:assignmentId/attempt-settings',...manage,async(req,res)=>{let db;try{await attempts.ensure();const limit=parseLimit(req.body.max_attempts);db=await pool.connect();await db.query('BEGIN');const a=await access(req,db);const studentId=Number(req.body.student_id);
 if(!Number.isSafeInteger(studentId)||studentId<1)throw Object.assign(Error('Choose a student'),{status:400});
 const member=await db.query(`SELECT 1 FROM class_enrollments ce JOIN courses c ON c.id=ce.class_id JOIN users u ON u.id=ce.student_user_id WHERE u.role='student' AND ce.student_user_id=$1 AND COALESCE(c.master_course_id,c.id)=$2 AND ($3::integer IS NULL OR ce.class_id=$3)`,[studentId,a.class_id,a.cohort_id]);if(!member.rows.length)throw Object.assign(Error('Student is not enrolled in this assignment.'),{status:403});
 await db.query('SELECT pg_advisory_xact_lock($1::integer,$2::integer)',[a.id,studentId]);
 if(req.body.remove===true)await db.query('DELETE FROM assignment_attempt_overrides WHERE assignment_id=$1 AND student_id=$2',[a.id,studentId]);
 else await db.query(`INSERT INTO assignment_attempt_overrides(assignment_id,student_id,max_attempts,updated_by) VALUES($1,$2,$3,$4) ON CONFLICT(assignment_id,student_id) DO UPDATE SET max_attempts=EXCLUDED.max_attempts,updated_by=EXCLUDED.updated_by,updated_at=NOW()`,[a.id,studentId,limit,req.user.id]);
 await db.query('COMMIT');res.json({ok:true});}catch(e){if(db)await db.query('ROLLBACK');res.status(e.status||500).json({error:e.status?e.message:'Could not save attempt override.'});}finally{db?.release();}});
 return router;
}
module.exports={createAssignmentAttemptRouter};
