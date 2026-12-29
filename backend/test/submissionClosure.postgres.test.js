const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
const {Pool}=require('pg'),{createSubmissionClosure}=require('../server/submissionClosure'),{createSubmissionDeadline}=require('../server/submissionDeadline');
const bin=process.env.POSTGRES_TEST_BIN;
test('scope, schedule, permissions, audit, preservation and in-flight closure',{skip:!bin},async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lms-closure-'));let pool,started=false;
 function pg(cmd,args){const r=spawnSync(path.join(bin,cmd),args,{encoding:'utf8'});assert.equal(r.status,0,r.stderr||r.stdout)}
 try{
 pg('initdb',['-D',dir+'/data','-A','trust','-U','test','--no-locale']);pg('pg_ctl',['-D',dir+'/data','-l',dir+'/log','-o',`-k ${dir} -h '' -p 58464`,'-w','start']);started=true;pool=new Pool({host:dir,port:58464,user:'test',database:'postgres'});
 await pool.query(`CREATE TABLE users(id INTEGER PRIMARY KEY,school_id INTEGER);CREATE TABLE courses(id INTEGER PRIMARY KEY,title TEXT,teacher_id INTEGER,master_course_id INTEGER,school_id INTEGER);CREATE TABLE course_teachers(course_id INTEGER,teacher_id INTEGER);CREATE TABLE class_enrollments(class_id INTEGER,student_user_id INTEGER);CREATE TABLE assignments(id INTEGER PRIMARY KEY,class_id INTEGER,cohort_id INTEGER,due_date TIMESTAMPTZ,submission_required BOOLEAN);CREATE TABLE submissions(id INTEGER PRIMARY KEY,score NUMERIC,content TEXT);CREATE TABLE attendance_records(id INTEGER PRIMARY KEY,status TEXT);
 INSERT INTO users VALUES(1,1),(2,1),(3,1),(4,2),(10,1),(11,1),(12,1);INSERT INTO courses VALUES(100,'Master',1,NULL,1),(101,'A',2,100,1),(102,'B',3,100,1),(200,'Other',4,NULL,2);INSERT INTO class_enrollments VALUES(101,10),(102,11);INSERT INTO assignments VALUES(20,100,NULL,NULL,TRUE),(21,101,NULL,NULL,TRUE),(22,102,NULL,NULL,TRUE),(23,100,101,NULL,TRUE),(24,100,NULL,'2000-01-01',TRUE);INSERT INTO submissions VALUES(1,87.5,'Keep work');INSERT INTO attendance_records VALUES(1,'Present');`);
 const c=createSubmissionClosure(pool),m={id:1,role:'teacher'},a={id:2,role:'teacher'},b={id:3,role:'teacher'},closed={closed:true,closes_at:null},open={closed:false,closes_at:null};
 assert.equal((await c.status(100,m)).effective_closed,false);
 for(const id of [100,102])await assert.rejects(c.save(id,a,closed),{status:403});await assert.rejects(c.save(200,{id:1,role:'admin'},closed),{status:403});await assert.rejects(c.save(101,a,{closed:true,closes_at:'bad'}),{status:400});
 await c.save(101,a,closed);for(const id of [20,21,23])await assert.rejects(c.check(id,10),{code:'CLASS_SUBMISSIONS_CLOSED'});await c.check(20,11);await c.check(22,11);
 // Root class is also a real cohort: its cohort setting must not close B.
 await pool.query('INSERT INTO class_enrollments VALUES(100,12)');

 const d=createSubmissionDeadline(pool,null,c);await d.ensure();await pool.query('INSERT INTO assignment_late_permissions(assignment_id,student_id,teacher_id,enabled) VALUES(24,10,1,TRUE)');await assert.rejects(d.check(24,10,{hold:true}),{code:'CLASS_SUBMISSIONS_CLOSED'});
 await c.save(101,a,open);await c.check(20,10);assert.equal((await d.check(24,10)).late,true);
 await c.save(100,m,{...closed,scope:'master'});await c.save(101,a,open);for(const [id,s] of [[20,10],[22,11]])await assert.rejects(c.check(id,s),{code:'CLASS_SUBMISSIONS_CLOSED'});assert.equal((await c.status(101,a)).effective_closed,true);await c.save(100,m,{...open,scope:'master'});
 await c.save(102,b,{closed:false,closes_at:'2099-01-01T00:00:00+08:00'});await c.check(20,11);await c.save(102,b,{closed:false,closes_at:'2000-01-01T00:00:00+08:00'});await assert.rejects(c.check(20,11),{code:'CLASS_SUBMISSIONS_CLOSED'});await c.check(20,10);await c.save(102,b,open);
 const client=await pool.connect();try{await client.query('BEGIN');await c.check(20,10,client);let done=false;const closing=c.save(100,m,{...closed,scope:'master'}).then(()=>{done=true});await new Promise(r=>setTimeout(r,80));assert.equal(done,false);await client.query('COMMIT');await closing;}finally{client.release()}
 await assert.rejects(c.check(20,10),{code:'CLASS_SUBMISSIONS_CLOSED'});assert.deepEqual((await pool.query('SELECT * FROM submissions')).rows,[{id:1,score:'87.5',content:'Keep work'}]);assert.equal((await pool.query('SELECT status FROM attendance_records')).rows[0].status,'Present');assert.equal(Number((await pool.query('SELECT COUNT(*) FROM class_submission_closure_audit')).rows[0].count),9);
 // A linked quiz must not bypass the assignment closure or overwrite saved answers.
 await pool.query(`CREATE TABLE assessments(id INTEGER PRIMARY KEY,gradebook_assignment_id INTEGER);CREATE TABLE assessment_attempts(id INTEGER PRIMARY KEY,assessment_id INTEGER,student_user_id INTEGER,status TEXT,answers_json JSONB,expires_at TIMESTAMPTZ,submitted_at TIMESTAMPTZ,autosaved_at TIMESTAMPTZ,auto_points NUMERIC,manual_points NUMERIC,score_percent NUMERIC,graded_at TIMESTAMPTZ,attempt_number INTEGER);INSERT INTO assessments VALUES(1,20);INSERT INTO assessment_attempts(id,assessment_id,student_user_id,status,answers_json) VALUES(1,1,10,'in_progress','{"saved":"Keep answers"}');`);
 const vm=require('node:vm'),source=fs.readFileSync(require.resolve('../server/routes/assessmentRoutes'),'utf8');const start=source.indexOf('router.post(\n  "/assessment-attempts/:attemptId/submit"');const code=source.slice(start,source.indexOf('\nrouter.get(',start));let handler;
 vm.runInNewContext(code,{router:{post(_p,...h){handler=h.at(-1)}},authenticateJWT:()=>{},requireRole:()=>()=>{},pool,submissionClosure:c,parseId:Number,recordAssessmentAudit:async()=>{},calculateAttempt:async()=>({isGraded:false,autoPoints:0,manualPoints:0,scorePercent:0}),syncAttemptToGradebook:async()=>{},console});
 let status=200,body;const res={status(n){status=n;return this},json(b){body=b;return this}},req={params:{attemptId:'1'},user:{id:10},body:{answers:{new:'Changed'}}};
 await handler(req,res);assert.equal(status,403);assert.equal(body.code,'CLASS_SUBMISSIONS_CLOSED');assert.deepEqual((await pool.query('SELECT status,answers_json FROM assessment_attempts')).rows[0],{status:'in_progress',answers_json:{saved:'Keep answers'}});
 await c.save(100,m,{...open,scope:'master'});status=200;await handler(req,res);assert.equal(status,200);assert.equal((await pool.query('SELECT status FROM assessment_attempts')).rows[0].status,'submitted');
 await c.save(100,m,{...closed,scope:'cohort'});await assert.rejects(c.check(20,12),{code:'CLASS_SUBMISSIONS_CLOSED'});await c.check(20,11);assert.equal((await c.status(100,m,'master')).effective_closed,false);assert.equal((await c.status(100,m,'cohort')).effective_closed,true);await c.save(100,m,{...open,scope:'cohort'});
 // Read Aloud rejects before parsing an audio upload when submissions are closed.
 await c.save(100,m,{...closed,scope:'master'});
 const express=require('express'),jwt=require('jsonwebtoken');let uploadReached=false;
 const app=express();app.use('/api/assignments',require('../server/routes/readAloudRoutes').createReadAloudRouter(pool,d,{studentHasLiveCourseAccess:async()=>true,assignmentIsAvailableToStudents:()=>true,provider:{configured:()=>true},uploadAudio:(_q,_s,next)=>{uploadReached=true;next()}}));
 const server=await new Promise(resolve=>{const server=app.listen(0,'127.0.0.1',()=>resolve(server))});
 try{const response=await fetch(`http://127.0.0.1:${server.address().port}/api/assignments/20/read-aloud/attempts`,{method:'POST',headers:{Authorization:'Bearer '+jwt.sign({id:10,role:'student'},process.env.JWT_SECRET||'super-lms-development-secret-change-before-production')}});assert.equal(response.status,403);assert.match((await response.json()).error,/submissions are closed/);assert.equal(uploadReached,false);}finally{await new Promise(r=>server.close(r))}


 }finally{if(pool)await pool.end();if(started)pg('pg_ctl',['-D',dir+'/data','-m','immediate','-w','stop']);fs.rmSync(dir,{recursive:true,force:true})}
});
