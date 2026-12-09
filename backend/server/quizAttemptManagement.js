const crypto = require('node:crypto');
const {quizActor} = require('./quizAccess');
const {validateQuiz} = require('./quizGrading');
const {validatePolicy} = require('./quizDelivery');
const error = (message,status=400) => Object.assign(new Error(message),{status});
function attempts(value){return validatePolicy({maxAttempts:value}).maxAttempts;}
async function writeDefault(db,id,value){
 await db.query(`INSERT INTO teacher_quiz_policies(quiz_id,scope,target_id,config)
 VALUES($1,'master',0,$2::jsonb) ON CONFLICT(quiz_id,scope,target_id)
 DO UPDATE SET config=jsonb_set(teacher_quiz_policies.config,'{maxAttempts}',to_jsonb($3::integer),true)`,
 [id,JSON.stringify({opensAt:null,closesAt:null,timeLimitMinutes:null,maxAttempts:value}),value]);
}
async function saveQuizDraft(pool,req,body){
 const questions=validateQuiz(body);
 const count=body.max_attempts===undefined?undefined:attempts(body.max_attempts);
 const db=await pool.connect();
 try{
  await db.query('BEGIN');
  let id=body.id;
  if(id){
   const found=(await db.query(`SELECT q.* FROM teacher_quizzes q WHERE q.id=$1
    AND (q.author_id=$2 OR $2::integer IS NULL) AND q.school_id IS NOT DISTINCT FROM $3 FOR UPDATE`,[id,quizActor(req),req.schoolId])).rows[0];
   if(!found)throw error('Quiz unavailable',404);
   const used=(await db.query(`SELECT EXISTS(SELECT 1 FROM teacher_quiz_responses WHERE survey_id=$1)
    OR EXISTS(SELECT 1 FROM teacher_quiz_attempts WHERE quiz_id=$1) AS used`,[id])).rows[0].used;
   if(found.assignment_id||used)throw error('Questions are locked after gradebook linking or an attempt starts. Use Save attempt limit to change attempts only.',409);
   await db.query('UPDATE teacher_quizzes SET title=$1,description=$2,questions=$3 WHERE id=$4',[body.title.trim(),String(body.description||'').slice(0,10000),JSON.stringify(questions),id]);
  }else{
   id=crypto.randomUUID();
   await db.query('INSERT INTO teacher_quizzes(id,school_id,author_id,title,description,questions) VALUES($1,$2,$3,$4,$5,$6)',[id,req.schoolId,req.user.id,body.title.trim(),String(body.description||'').slice(0,10000),JSON.stringify(questions)]);
  }
  if(count!==undefined||!body.id)await writeDefault(db,id,count??1);
  await db.query('COMMIT');return {id};
 }catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
}
async function updateAttemptDefault(pool,req,id,value){
 const count=attempts(value),db=await pool.connect();
 try{
  await db.query('BEGIN');
  const found=await db.query(`SELECT id FROM teacher_quizzes WHERE id=$1 AND (author_id=$2 OR $2::integer IS NULL)
   AND school_id IS NOT DISTINCT FROM $3 FOR UPDATE`,[id,quizActor(req),req.schoolId]);
  if(!found.rows.length)throw error('Quiz unavailable',404);
  await writeDefault(db,id,count);await db.query('COMMIT');return {max_attempts:count};
 }catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
}
module.exports={saveQuizDraft,updateAttemptDefault,attempts};
