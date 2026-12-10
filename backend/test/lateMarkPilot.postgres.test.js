const {test}=require('node:test'),assert=require('node:assert/strict');const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');const {Pool}=require('pg');
const {createLateMarkPilot,capFor}=require('../server/lateMarkPilot');
test('approved cap schedule uses Beijing calendar dates and caps rather than multiplies',()=>{for(const [i,cap]of [100,90,80,70,50,0,0].entries())assert.equal(capFor('2026-12-08T09:00:00+08:00',`2026-12-${String(8+i).padStart(2,'0')}T12:00:00+08:00`).cap_percent,cap);assert.equal(capFor('2026-12-08T15:59:00Z','2026-12-08T16:01:00Z').days_late,1);assert.equal(capFor('2026-12-08','2026-12-07').cap_percent,100);});
const bin=process.env.POSTGRES_TEST_BIN;
test('Accounting-only caps enforce stored grades across save paths, preserve raw marks and support audited waivers',{skip:!bin},async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lms-late-cap-'));let pool,started=false;function pg(cmd,args){const r=spawnSync(path.join(bin,cmd),args,{encoding:'utf8'});assert.equal(r.status,0,r.stderr||r.stdout);}
 try{pg('initdb',['-D',dir+'/data','-A','trust','-U','test','--no-locale']);pg('pg_ctl',['-D',dir+'/data','-l',dir+'/log','-o',`-k ${dir} -h '' -p 58443`,'-w','start']);started=true;pool=new Pool({host:dir,port:58443,user:'test',database:'postgres'});
 await pool.query(`CREATE TABLE users(id INTEGER PRIMARY KEY,role TEXT,email TEXT,name TEXT);CREATE TABLE courses(id INTEGER PRIMARY KEY,title TEXT,master_course_id INTEGER);CREATE TABLE class_enrollments(class_id INTEGER,student_user_id INTEGER);
 CREATE TABLE assignments(id INTEGER PRIMARY KEY,class_id INTEGER,cohort_id INTEGER,due_date TIMESTAMPTZ,teacher_id INTEGER,title TEXT,submission_required BOOLEAN DEFAULT TRUE,created_at TIMESTAMPTZ DEFAULT '2026-12-10T00:00:00+08:00');
 CREATE TABLE submissions(id SERIAL PRIMARY KEY,assignment_id INTEGER,student_id INTEGER,student_email TEXT,score NUMERIC,grade TEXT,rubric_selection JSONB,feedback TEXT,teacher_id INTEGER,course_id INTEGER,assignment_title TEXT,student_name TEXT,original_file_name TEXT,stored_file_name TEXT,file_path TEXT,content TEXT);
 CREATE TABLE submission_attachments(id SERIAL PRIMARY KEY,submission_id INTEGER,assignment_id INTEGER,student_email TEXT,original_name TEXT,stored_name TEXT,file_path TEXT,mime_type TEXT,size_bytes INTEGER,file_data BYTEA,created_at TIMESTAMPTZ DEFAULT NOW());
 INSERT INTO users VALUES(1,'teacher','teacher@test','Teacher'),(2,'student','pilot@test','Pilot learner'),(3,'student','other@test','Other learner');
 INSERT INTO courses VALUES(169,'Accounting 11 for Grade 12s',NULL),(11,'Accounting 11A',NULL),(12,'Accounting 11B',11);INSERT INTO class_enrollments VALUES(169,2),(11,3);
 INSERT INTO assignments(id,class_id,cohort_id,due_date,teacher_id,title,submission_required) VALUES(100,169,NULL,'2026-12-08T09:00:00+08:00',1,'Pilot work',TRUE),(200,11,NULL,'2026-12-08T09:00:00+08:00',1,'Other class work',TRUE);
 INSERT INTO submissions(assignment_id,student_id,student_email,score,grade,rubric_selection,content) VALUES(100,2,'pilot@test',100,'100%','{"overallScore":100,"DO":6}','Original work'),(200,3,'other@test',100,'100%','{"overallScore":100}','Other work');`);
 const pilot=createLateMarkPilot(pool);await pilot.ensure();await pilot.ensure();
 const deadlines=require('../server/submissionDeadline').createSubmissionDeadline(pool,pilot);const held=require('../server/heldSubmissions').createHeldSubmissions(pool,deadlines,async()=>{});await held.ensure();
 const client=await pool.connect();
 async function transaction(fn){try{await client.query('BEGIN');const v=await fn();await client.query('COMMIT');return v;}catch(e){await client.query('ROLLBACK');throw e;}}
 const mark=async()=> (await pool.query('SELECT * FROM submissions WHERE assignment_id=100')).rows[0];
 // Disabled pilot never changes marks, even if receipt recording runs.
 await transaction(()=>pilot.capture(client,100,2,'2026-12-10T10:00:00+08:00','2026-12-08T09:00:00+08:00',1));assert.equal(Number((await mark()).score),100);
 await pool.query('INSERT INTO late_mark_pilots(class_id,enabled,enabled_by) VALUES(169,TRUE,1)');
 await pool.query("UPDATE assignments SET created_at='2026-12-09T23:59:59+08:00' WHERE id=100");
 await transaction(()=>pilot.capture(client,100,2,'2026-12-10','2026-12-08',1));assert.equal(Number((await mark()).score),100);assert.equal(await pilot.preview(100,2),null);
 await pool.query("UPDATE assignments SET created_at='2026-12-10T00:00:00+08:00' WHERE id=100");
 await pool.query(`INSERT INTO assignment_held_work(assignment_id,student_id,student_email,student_name,due_at,method,content,received_at) VALUES(100,2,'pilot@test','Pilot learner','2026-12-08T09:00:00+08:00','text','Late response','2026-12-10T10:00:00+08:00')`);
 const before=await pilot.preview(100,2);assert.equal(before.days_late,2);assert.equal(before.cap_percent,80);assert.equal(Number((await mark()).score),100);
 // Teacher accepts much later; original receipt still produces 80%, not zero.
 await transaction(async()=>{await held.lock(client,100,2);await held.promote(client,100,2,null);});let saved=await mark();assert.equal(Number(saved.score),80);assert.equal(Number(saved.late_original_score),100);assert.equal(saved.rubric_selection.latePenalty.daysLate,2);
 // Re-saving raw 100 repeatedly does not compound the cap; lower earned work stays lower.
 for(let i=0;i<2;i++)await pool.query("UPDATE submissions SET score=100,grade='100%',rubric_selection='{\"overallScore\":100,\"DO\":6}' WHERE assignment_id=100");assert.equal(Number((await mark()).score),80);
 await pool.query("UPDATE submissions SET score=60,grade='60%',rubric_selection='{\"overallScore\":60}' WHERE assignment_id=100");assert.equal(Number((await mark()).score),60);
 await pool.query("UPDATE submissions SET score=100,grade='100%',rubric_selection='{\"overallScore\":100}' WHERE assignment_id=100");
 await assert.rejects(transaction(()=>pilot.setWaiver(client,100,2,true,'',1)),/reason/);assert.equal(Number((await mark()).score),80);
 await transaction(()=>pilot.setWaiver(client,100,2,true,'Approved absence',1));assert.equal(Number((await mark()).score),100);assert.equal((await mark()).rubric_selection.latePenalty.waived,true);
 await transaction(()=>pilot.setWaiver(client,100,2,false,'',1));assert.equal(Number((await mark()).score),80);
 await pool.query("UPDATE submissions SET score=NULL,grade='EX',rubric_selection='{\"excused\":true}' WHERE assignment_id=100");await transaction(()=>pilot.setWaiver(client,100,2,true,'Exception',1));assert.equal((await mark()).score,null);assert.equal((await mark()).grade,'EX');
 // Other classes and students cannot acquire Accounting pilot decisions.
 await transaction(()=>pilot.capture(client,200,3,'2026-12-13','2026-12-08',1));assert.equal((await pool.query('SELECT COUNT(*) FROM late_mark_decisions WHERE assignment_id=200')).rows[0].count,'0');
 await assert.rejects(transaction(()=>pilot.setWaiver(client,200,3,true,'Not in pilot',1)),/not in/);
 assert.equal(Number((await pool.query('SELECT score FROM submissions WHERE assignment_id=200')).rows[0].score),100);
 assert.ok(Number((await pool.query('SELECT COUNT(*) FROM late_mark_audit')).rows[0].count)>=4);
 client.release();
 }finally{await pool?.end();if(started)pg('pg_ctl',['-D',dir+'/data','-m','immediate','-w','stop']);fs.rmSync(dir,{recursive:true,force:true});}
});
