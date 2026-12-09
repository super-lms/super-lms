const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
const {Pool}=require('pg');
const {saveQuizDraft,updateAttemptDefault}=require('../server/quizAttemptManagement');
const bin=process.env.POSTGRES_TEST_BIN;
test('builder attempt settings save atomically and later overrides preserve schedules and work',{skip:!bin},async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lms-attempt-'));let pool,started=false;
 function pg(cmd,args){const r=spawnSync(path.join(bin,cmd),args,{encoding:'utf8'});assert.equal(r.status,0,r.stderr||r.stdout);}
 try{
 pg('initdb',['-D',dir+'/data','-A','trust','-U','test','--no-locale']);pg('pg_ctl',['-D',dir+'/data','-l',dir+'/log','-o',`-k ${dir} -h '' -p 58441`,'-w','start']);started=true;
 pool=new Pool({host:dir,port:58441,user:'test',database:'postgres'});
 await pool.query(`CREATE TABLE teacher_quizzes(id UUID PRIMARY KEY,school_id INTEGER,author_id INTEGER,title TEXT,description TEXT,questions TEXT,assignment_id INTEGER);
 CREATE TABLE teacher_quiz_policies(quiz_id UUID REFERENCES teacher_quizzes(id),scope TEXT,target_id INTEGER,config JSONB,PRIMARY KEY(quiz_id,scope,target_id));
 CREATE TABLE teacher_quiz_attempts(id INTEGER,quiz_id UUID,student_id INTEGER,answers JSONB);
 CREATE TABLE teacher_quiz_responses(id INTEGER,survey_id UUID,student_user_id INTEGER,marks TEXT);`);
 const req={user:{id:4,role:'teacher'},schoolId:12};
 const body={title:'Practice',questions:[{id:'q',title:'Which?',type:'Multiple Choice',required:true,options:['A','B'],points:2,answerKey:'B'}],max_attempts:2};
 const {id}=await saveQuizDraft(pool,req,body);
 const config=async()=>(await pool.query("SELECT config FROM teacher_quiz_policies WHERE quiz_id=$1 AND scope='master'",[id])).rows[0].config;
 assert.equal((await config()).maxAttempts,2);
 await assert.rejects(saveQuizDraft(pool,req,{...body,max_attempts:0}),/whole number/);
 assert.equal((await pool.query('SELECT COUNT(*) FROM teacher_quizzes')).rows[0].count,'1');
 await pool.query("UPDATE teacher_quiz_policies SET config=config || '{\"timeLimitMinutes\":30,\"closesAt\":\"2027-01-01T00:00:00Z\"}'::jsonb WHERE quiz_id=$1",[id]);
 await pool.query("INSERT INTO teacher_quiz_policies VALUES($1,'student',9,'{\"maxAttempts\":4}')",[id]);
 await saveQuizDraft(pool,req,{...body,id,max_attempts:3});assert.equal((await config()).timeLimitMinutes,30);assert.equal((await config()).maxAttempts,3);
 await pool.query("INSERT INTO teacher_quiz_attempts VALUES(1,$1,9,'{\"q\":\"B\"}')",[id]);
 const before=(await pool.query('SELECT * FROM teacher_quiz_attempts')).rows;
 await assert.rejects(saveQuizDraft(pool,req,{...body,id}),/locked/);
 await updateAttemptDefault(pool,req,id,5);assert.equal((await config()).maxAttempts,5);assert.equal((await config()).closesAt,'2027-01-01T00:00:00Z');
 assert.equal((await pool.query("SELECT config FROM teacher_quiz_policies WHERE scope='student'")).rows[0].config.maxAttempts,4);
 assert.deepEqual((await pool.query('SELECT * FROM teacher_quiz_attempts')).rows,before);
 await assert.rejects(updateAttemptDefault(pool,{...req,user:{id:99,role:'teacher'}},id,2),/unavailable/);
 await assert.rejects(updateAttemptDefault(pool,{user:{id:99,role:'admin'},schoolId:99},id,2),/unavailable/);
 await updateAttemptDefault(pool,{user:{id:99,role:'admin'},schoolId:12},id,6);assert.equal((await config()).maxAttempts,6);
 await pool.query('ALTER TABLE teacher_quiz_policies ADD CONSTRAINT forced_failure CHECK(target_id<>0) NOT VALID');
 await assert.rejects(saveQuizDraft(pool,req,{...body,title:'Must roll back'}),/forced_failure/);
 assert.equal((await pool.query('SELECT COUNT(*) FROM teacher_quizzes')).rows[0].count,'1');
 }finally{await pool?.end();if(started)pg('pg_ctl',['-D',dir+'/data','-m','immediate','-w','stop']);fs.rmSync(dir,{recursive:true,force:true});}
});
