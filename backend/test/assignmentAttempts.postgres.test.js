const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm'),{spawnSync}=require('node:child_process');
const {Pool}=require('pg'),express=require('express'),jwt=require('jsonwebtoken'),multer=require('multer');
const {authenticateJWT,requireRole}=require('../middleware/auth');
const {createAssignmentAttempts}=require('../server/assignmentAttempts');
const {createAssignmentAttemptRouter}=require('../server/routes/assignmentAttemptRoutes');
const bin=process.env.POSTGRES_TEST_BIN;
test('real student upload/save/delete routes share attempts and preserve history under teacher overrides',{skip:!bin},async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lms-assignment-attempt-'));let pool,server,started=false;
 function pg(cmd,args){const r=spawnSync(path.join(bin,cmd),args,{encoding:'utf8'});assert.equal(r.status,0,r.stderr||r.stdout);}
 try{
 pg('initdb',['-D',dir+'/data','-A','trust','-U','test','--no-locale']);pg('pg_ctl',['-D',dir+'/data','-l',dir+'/log','-o',`-k ${dir} -h '' -p 58442`,'-w','start']);started=true;
 pool=new Pool({host:dir,port:58442,user:'test',database:'postgres'});
 await pool.query(`CREATE TABLE users(id INTEGER PRIMARY KEY,name TEXT,email TEXT,role TEXT);
 CREATE TABLE courses(id INTEGER PRIMARY KEY,teacher_id INTEGER,master_course_id INTEGER);
 CREATE TABLE course_teachers(course_id INTEGER,teacher_id INTEGER);CREATE TABLE class_enrollments(class_id INTEGER,student_user_id INTEGER);
 CREATE TABLE assignments(id INTEGER PRIMARY KEY,teacher_id INTEGER,cohort_id INTEGER,class_id INTEGER,title TEXT,description TEXT,available_from TIMESTAMPTZ,due_date TIMESTAMPTZ,subcategory_id INTEGER,is_published BOOLEAN,submission_required BOOLEAN);
 CREATE TABLE submissions(id SERIAL PRIMARY KEY,assignment_id INTEGER,student_id INTEGER,teacher_id INTEGER,course_id INTEGER,assignment_title TEXT,student_name TEXT,student_email TEXT,original_file_name TEXT,stored_file_name TEXT,file_path TEXT,content TEXT,score NUMERIC,feedback TEXT,grade TEXT,rubric_selection JSONB);
 CREATE TABLE submission_attachments(id SERIAL PRIMARY KEY,submission_id INTEGER REFERENCES submissions(id),assignment_id INTEGER,student_email TEXT,original_name TEXT,stored_name TEXT,file_path TEXT,mime_type TEXT,size_bytes INTEGER,file_data BYTEA,created_at TIMESTAMPTZ DEFAULT NOW());
 INSERT INTO users VALUES(1,'Teacher','teacher@test','teacher'),(2,'Student','student@test','student'),(3,'Outsider','other@test','teacher');
 INSERT INTO courses VALUES(11,1,NULL);INSERT INTO class_enrollments VALUES(11,2);
 INSERT INTO assignments VALUES(10,1,NULL,11,'Upload work','',NULL,NULL,1,TRUE,TRUE),(20,1,NULL,11,'Existing work','',NULL,NULL,1,TRUE,TRUE);`);
 await pool.query('ALTER TABLE courses ADD COLUMN title TEXT; ALTER TABLE courses ADD COLUMN school_id INTEGER');
 const closure=require('../server/submissionClosure').createSubmissionClosure(pool);
 const attempts=createAssignmentAttempts(pool);await attempts.ensure();await pool.query('UPDATE assignments SET max_attempts=1 WHERE id=10');
 const app=express();app.use(express.json());app.use('/api/assignments',createAssignmentAttemptRouter(pool,attempts));
 const context={app,pool,authenticateJWT,requireRole,assignmentAttempts:attempts,fs,path,uploadDir:dir,console,
 ensureSubmissionAttachmentsTable:async()=>{},studentHasLiveCourseAccess:async()=>true,assignmentIsAvailableToStudents:()=>true,
 handleStudentAttachmentUpload:multer({dest:dir}).single('attachment'),submissionDeadlines:{holdMiddleware:(req,res,next)=>next(),check:async()=>({late:false}),checkClosure:closure.check,record:async()=>{}},heldSubmissions:{pending:async()=>[]}};
 await pool.query(`CREATE SEQUENCE assignment_test_ids START 100;ALTER TABLE assignments ALTER COLUMN id SET DEFAULT nextval('assignment_test_ids');
 ALTER TABLE assignments ADD COLUMN points_possible NUMERIC DEFAULT 100, ADD COLUMN scoring_method TEXT DEFAULT 'rubric',ADD COLUMN single_score_know_percent NUMERIC DEFAULT 25,ADD COLUMN single_score_do_percent NUMERIC DEFAULT 50,ADD COLUMN single_score_understand_percent NUMERIC DEFAULT 25,ADD COLUMN sort_order INTEGER,ADD COLUMN updated_at TIMESTAMPTZ;
 CREATE TABLE course_categories(id INTEGER PRIMARY KEY,weight_percent NUMERIC);CREATE TABLE category_subcategories(id INTEGER PRIMARY KEY,course_category_id INTEGER,weight_percent_of_parent NUMERIC);
 INSERT INTO course_categories VALUES(1,100);INSERT INTO category_subcategories VALUES(1,1,100);`);
 Object.assign(context,{ensureAssignmentRuntimeColumns:async()=>{},ensureAssignmentTimeZones:async()=>{},parseAssignmentAttemptLimit:require('../server/assignmentAttempts').parseLimit,resolveContentCourseId:async id=>Number(id),resolveAssignmentCohort:async()=>null});
 const source=fs.readFileSync(path.join(__dirname,'../server/app.js'),'utf8');
 const createStart=source.indexOf('app.post("/api/assignments",');vm.runInNewContext(source.slice(createStart,source.indexOf('/* DUPLICATE ASSIGNMENT */',createStart)),context);
 const editStart=source.indexOf('app.put("/api/assignments/:assignmentId",');vm.runInNewContext(source.slice(editStart,source.indexOf('app.get("/api/assignments/:assignmentId/resources"',editStart)),context);
 const textStart=source.indexOf('app.post("/api/assignments/:assignmentId/student-submit"');vm.runInNewContext(source.slice(textStart,source.indexOf('/*',textStart+10)),context);
 const filePos=source.indexOf('  "/api/assignments/:assignmentId/student-attachments",');vm.runInNewContext(source.slice(source.lastIndexOf('app.post(',filePos),source.indexOf('/* TEACHER IMPORT',filePos)),context);
 const delStart=source.indexOf('app.delete("/api/student-attachments/:attachmentId"');vm.runInNewContext(source.slice(delStart,source.indexOf('/* GET ASSIGNMENT GRADEBOOK */',delStart)),context);
 server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});const base=`http://127.0.0.1:${server.address().port}`;
 const auth=(id,role)=>({Authorization:'Bearer '+jwt.sign({id,role,email:id===2?'student@test':'teacher@test'},process.env.JWT_SECRET||'super-lms-development-secret-change-before-production')});
 async function upload(name){const body=new FormData();body.append('attachment',new Blob(['file '+name],{type:'text/plain'}),name);return fetch(base+'/api/assignments/10/student-attachments',{method:'POST',headers:auth(2,'student'),body});}
 async function submit(content='My work',assignmentId=10){const r=await fetch(base+'/api/assignments/'+assignmentId+'/student-submit',{method:'POST',headers:{...auth(2,'student'),'Content-Type':'application/json'},body:JSON.stringify({student_name:'Student',content})});return {status:r.status,body:await r.json()};}
 async function metadata(url,method,max,include=true){const body={class_id:11,teacher_id:1,title:'Managed assignment',subcategory_id:1,submission_required:true};if(include)body.max_attempts=max;const r=await fetch(base+url,{method,headers:{...auth(1,'teacher'),'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};}
 const created=await metadata('/api/assignments','POST',2);assert.equal(created.status,200);assert.equal(created.body.max_attempts,2);
 const editUrl='/api/assignments/'+created.body.id;assert.equal((await metadata(editUrl,'PUT',3)).body.max_attempts,3);
 assert.equal((await metadata(editUrl,'PUT',undefined,false)).body.max_attempts,3);assert.equal((await metadata(editUrl,'PUT',null)).body.max_attempts,null);
 assert.equal((await metadata(editUrl,'PUT',99)).status,400);
 assert.equal((await upload('first.txt')).status,200);assert.equal((await upload('second.txt')).status,200);
 let state=await attempts.publicState(10,2);assert.equal(state.used,1);assert.equal(state.active,true);assert.equal(state.can_edit,true);
 let saved=await submit();assert.equal(saved.status,200);assert.equal(saved.body.attempt_settings.can_edit,false);
 assert.equal((await submit()).status,200);assert.equal((await attempts.publicState(10,2)).used,1);
 assert.equal((await upload('blocked.txt')).status,403);assert.equal((await submit('Changed answer')).status,403);
 const first=(await pool.query('SELECT id FROM submission_attachments ORDER BY id')).rows[0].id;
 assert.equal((await fetch(base+'/api/student-attachments/'+first,{method:'DELETE',headers:auth(2,'student')})).status,403);
 assert.equal((await pool.query('SELECT COUNT(*) FROM submission_attachments')).rows[0].count,'2');
 const override=async(id,role)=>fetch(base+'/api/assignments/10/attempt-settings',{method:'POST',headers:{...auth(id,role),'Content-Type':'application/json'},body:JSON.stringify({student_id:2,max_attempts:2})});
 assert.equal((await override(2,'student')).status,403);assert.equal((await override(3,'teacher')).status,403);assert.equal((await override(1,'teacher')).status,200);
 assert.equal((await submit('Revised answer')).status,200);state=await attempts.publicState(10,2);assert.equal(state.used,2);assert.equal(state.can_edit,false);
 const history=(await pool.query('SELECT snapshot FROM assignment_submission_attempts WHERE assignment_id=10 ORDER BY attempt_number')).rows;
 assert.equal(history[0].snapshot.submission.content,'My work');assert.equal(history[0].snapshot.attachments.length,2);assert.match(history[0].snapshot.attachments[0].file_data,/^\\x/);assert.equal(history[1].snapshot.submission.content,'Revised answer');
 await pool.query("INSERT INTO submissions(assignment_id,student_id,student_email,content) VALUES(20,2,'student@test','Legacy work');UPDATE assignments SET max_attempts=1 WHERE id=20");
 const db=await pool.connect();try{await db.query('BEGIN');await assert.rejects(attempts.begin(db,20,2),/used all/);await db.query('ROLLBACK');}finally{db.release();}
 assert.equal((await attempts.publicState(20,2)).used,1);
 // Two simultaneous first saves reserve one attempt and create only one submission.
 await pool.query("INSERT INTO assignments(id,teacher_id,class_id,title,submission_required,max_attempts) VALUES(50,1,11,'Concurrent save',TRUE,1)");
 const concurrent=await Promise.all([submit('Same answer',50),submit('Same answer',50)]);assert.deepEqual(concurrent.map(r=>r.status),[200,200]);
 assert.equal((await pool.query('SELECT COUNT(*) FROM submissions WHERE assignment_id=50')).rows[0].count,'1');assert.equal((await attempts.publicState(50,2)).used,1);
 // A teacher marking an uploaded draft ends its editing allowance even if Save was skipped.
 await pool.query("INSERT INTO assignments(id,teacher_id,class_id,title,submission_required,max_attempts) VALUES(40,1,11,'Graded draft',TRUE,1)");
 const draft=await pool.connect();try{await draft.query('BEGIN');await attempts.begin(draft,40,2);await draft.query("INSERT INTO submissions(assignment_id,student_id,student_email,content) VALUES(40,2,'student@test','Draft')");await draft.query('COMMIT');}finally{draft.release();}
 await pool.query('UPDATE submissions SET score=80 WHERE assignment_id=40');assert.equal((await attempts.publicState(40,2)).can_edit,false);
 // Late work shares one reserved attempt; approval, promotion and archival are atomic.
 const deadlines=require('../server/submissionDeadline').createSubmissionDeadline(pool,null,closure);
 const held=require('../server/heldSubmissions').createHeldSubmissions(pool,deadlines,async()=>{},attempts);await held.ensure();
 await pool.query("INSERT INTO assignments(id,teacher_id,class_id,title,due_date,submission_required,max_attempts) VALUES(30,1,11,'Late work','2000-01-01',TRUE,1)");
 await held.hold({assignmentId:30,studentId:2,studentEmail:'student@test',studentName:'Student',state:{due:'2000-01-01',late:true,pending:true},file:{originalname:'late.txt',filename:'late-file',mimetype:'text/plain',size:4,data:Buffer.from('late')}});
 await held.hold({assignmentId:30,studentId:2,studentEmail:'student@test',studentName:'Student',state:{due:'2000-01-01',late:true,pending:true},content:'Late answer'});
 assert.equal((await attempts.publicState(30,2)).used,1);assert.equal((await held.pending(30,2)).length,2);
 const promotion=await pool.connect();try{await promotion.query('BEGIN');await held.lock(promotion,30,2);await held.promote(promotion,30,2,null);await promotion.query('COMMIT');}finally{promotion.release();}
 assert.equal((await attempts.publicState(30,2)).active,false);assert.equal((await held.pending(30,2)).length,0);
 const late=(await pool.query('SELECT snapshot FROM assignment_submission_attempts WHERE assignment_id=30')).rows[0].snapshot;
 assert.equal(late.submission.content,'Late answer');assert.equal(late.attachments.length,1);

 // Closing must reject real text/file handlers without changing work or attempts.
 const before=JSON.stringify((await pool.query('SELECT * FROM submissions ORDER BY id')).rows);
 await closure.save(11,{id:1,role:'teacher'},{closed:true,closes_at:null});
 assert.equal((await submit('Blocked edit',50)).status,403);
 assert.equal((await upload('blocked.txt')).status,403);
 await assert.rejects(held.hold({assignmentId:30,studentId:2,studentEmail:'student@test',studentName:'Student',state:{due:'2000-01-01',late:true,pending:true},content:'Blocked late work'}),{code:'CLASS_SUBMISSIONS_CLOSED'});
 assert.equal(JSON.stringify((await pool.query('SELECT * FROM submissions ORDER BY id')).rows),before);
 await closure.save(11,{id:1,role:'teacher'},{closed:false,closes_at:null});
 assert.equal((await submit('Same answer',50)).status,200);
 }finally{if(server)await new Promise(resolve=>server.close(resolve));await pool?.end();if(started)pg('pg_ctl',['-D',dir+'/data','-m','immediate','-w','stop']);fs.rmSync(dir,{recursive:true,force:true});}
});
