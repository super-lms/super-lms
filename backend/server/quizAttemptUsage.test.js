const {test}=require('node:test'),assert=require('node:assert/strict');
const {createQuizDelivery}=require('./quizDelivery');
test('teacher override options expose reserved and legacy attempt usage for each enrolled student',async()=>{
 const pool={async query(sql){
  if(sql.startsWith('ALTER'))return {rows:[]};
  if(sql.startsWith('SELECT * FROM teacher_quizzes'))return {rows:[{id:'quiz',delivery_course_id:11}]};
  if(sql.startsWith('SELECT id,title,master_course_id FROM courses'))return {rows:[{id:11,title:'CTS 10A'}]};
  if(sql.startsWith('SELECT DISTINCT u.id'))return {rows:[{id:5,name:'Learner',class_id:11},{id:6,name:'New learner',class_id:11}]};
  if(sql.startsWith('SELECT * FROM teacher_quiz_policies'))return {rows:[]};
  if(sql.startsWith('SELECT student_id,SUM')){assert.match(sql,/NOT EXISTS/);assert.match(sql,/response_id=r.id/);return {rows:[{student_id:5,used:2}]};}
  throw Error(sql);
 }};
 const result=await createQuizDelivery(pool).options('quiz',{user:{id:3,role:'teacher'},schoolId:12});
 assert.equal(result.students[0].attempts_used,2);assert.equal(result.students[1].attempts_used,0);
});
