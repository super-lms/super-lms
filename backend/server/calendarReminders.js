const multer=require('multer');
const path=require('path');
const DAY=86400000;
const schoolDay = date => new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
function workingDay(key, holidays=[]) { const day=new Date(key+'T12:00:00+08:00').getUTCDay(); return day!==0 && day!==6 && !holidays.includes(key); }
function leadDate(event,config) {
 let date=schoolDay(new Date(event.starts_at)); let count=0;
 while(count<config.lead_days){date=schoolDay(new Date(new Date(date+'T12:00:00+08:00').getTime()-DAY));if(workingDay(date,config.holidays))count++;}
 return date;
}
function validateConfig(value,event) {
 const c={enabled:value.enabled===true,message:String(value.message||'').trim(),audiences:Array.isArray(value.audiences)?[...new Set(value.audiences.filter(x=>['bc_teacher','chinese_homeroom_teacher'].includes(x)))]:[],lead_days:Number(value.lead_days??3),morning:String(value.morning||'07:00'),before_minutes:Number(value.before_minutes??10),holidays:Array.isArray(value.holidays)?[...new Set(value.holidays)]:[],starts_at:value.starts_at||null,stops_at:value.stops_at||null};
 if(!Number.isInteger(c.lead_days)||c.lead_days<0||c.lead_days>60||!Number.isInteger(c.before_minutes)||c.before_minutes<0||c.before_minutes>1440||!/^([01]\d|2[0-3]):[0-5]\d$/.test(c.morning)||c.message.length>5000||c.holidays.length>400||c.holidays.some(x=>!/^\d{4}-\d{2}-\d{2}$/.test(x)||!Number.isFinite(Date.parse(x))))throw Error('Check working days, morning time, holiday dates and reminder minutes.');
 for(const key of ['starts_at','stops_at'])if(c[key]&&!Number.isFinite(Date.parse(c[key])))throw Error('Invalid reminder start or stop time.');
 if(c.starts_at&&c.stops_at&&Date.parse(c.starts_at)>=Date.parse(c.stops_at))throw Error('The reminder stop must follow its start.');
 if(c.enabled&&(!c.message||!c.audiences.length))throw Error('Enter a reminder message and choose at least one teacher group.');
 if(c.enabled&&event.all_day&&c.before_minutes)throw Error('Choose an event start time for the final reminder, or set reminder minutes to zero.');
 return c;
}
function dueReminder(event,config,now=new Date()) {
 if(!config?.enabled)return null;
 const stop=Math.min(Date.parse(event.ends_at),config.stops_at?Date.parse(config.stops_at):Infinity);
 if(now.getTime()>=stop || (config.starts_at&&now.getTime()<Date.parse(config.starts_at)))return null;
 const date=schoolDay(now),start=Date.parse(event.starts_at),revision=event.reminder_revision;
 if(config.before_minutes>0&&now.getTime()>=start-config.before_minutes*60000&&now.getTime()<start)return {kind:'final',occurrence_key:`${revision}:final`,expires_at:new Date(start).toISOString()};
 if(!workingDay(date,config.holidays)||date<leadDate(event,config)||date>schoolDay(new Date(start))||now.getTime()<Date.parse(date+'T'+config.morning+':00+08:00'))return null;
 // Once the event begins, a late visitor still receives today's notice until the stop time.
 return {kind:'daily',occurrence_key:`${revision}:daily:${date}`,expires_at:new Date(Math.min(stop,Date.parse(date+'T23:59:59.999+08:00'))).toISOString()};
}
function registerCalendarReminders(app,{pool,authenticateJWT,requireRole,ensureSchoolCalendarTables,calendarAudienceForUser}) {
 let schema;
 async function ensure(){if(!schema)schema=(async()=>{await ensureSchoolCalendarTables();await pool.query(`ALTER TABLE school_calendar_events ADD COLUMN IF NOT EXISTS teacher_reminder JSONB NOT NULL DEFAULT '{}'::jsonb; ALTER TABLE school_calendar_events ADD COLUMN IF NOT EXISTS reminder_revision INTEGER NOT NULL DEFAULT 0; CREATE TABLE IF NOT EXISTS calendar_reminder_acknowledgements (event_id INTEGER NOT NULL REFERENCES school_calendar_events(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, occurrence_key TEXT NOT NULL, kind TEXT NOT NULL, acknowledged_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY(event_id,user_id,occurrence_key));
CREATE TABLE IF NOT EXISTS calendar_reminder_attachments (id SERIAL PRIMARY KEY,event_id INTEGER NOT NULL REFERENCES school_calendar_events(id) ON DELETE CASCADE,name TEXT NOT NULL,mime_type TEXT NOT NULL,size_bytes INTEGER NOT NULL,file_data BYTEA NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE OR REPLACE FUNCTION calendar_reminder_event_revision() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF (NEW.title,NEW.starts_at,NEW.ends_at,NEW.all_day) IS DISTINCT FROM (OLD.title,OLD.starts_at,OLD.ends_at,OLD.all_day) THEN NEW.reminder_revision=OLD.reminder_revision+1; END IF; RETURN NEW; END $$;
DROP TRIGGER IF EXISTS calendar_reminder_event_revision ON school_calendar_events;
CREATE TRIGGER calendar_reminder_event_revision BEFORE UPDATE ON school_calendar_events FOR EACH ROW EXECUTE FUNCTION calendar_reminder_event_revision();`)
;})().catch(e=>{schema=null;throw e});await schema;}
 const wrap=fn=>async(req,res)=>{try{await ensure();await fn(req,res)}catch(e){console.error('Calendar reminder:',e);res.status(500).json({error:'Calendar reminders could not be loaded or saved. Please retry.'})}};
 async function userAudience(id){const u=await pool.query('SELECT role, observer_relationship FROM users WHERE id=$1',[id]);return calendarAudienceForUser(u.rows[0]);}
 const allowedFiles=new Set(['.pdf','.doc','.docx','.xls','.xlsx','.csv','.ppt','.pptx','.jpg','.jpeg','.png','.gif','.webp','.txt']);
 const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:10*1024*1024,files:1,fields:0},fileFilter:(req,file,cb)=>cb(null,allowedFiles.has(path.extname(file.originalname).toLowerCase()))}).single('file');
 async function attachmentAccess(req,id){const r=await pool.query('SELECT * FROM school_calendar_events WHERE id=$1',[id]);const e=r.rows[0];if(!e)return false;if(req.user.role==='admin')return true;const audience=await userAudience(req.user.id);return ['bc_teacher','chinese_homeroom_teacher'].includes(audience)&&e.teacher_reminder?.audiences?.includes(audience);}
 app.get('/api/calendar/events/:eventId/reminder-attachments',authenticateJWT,requireRole('admin','teacher','observer'),wrap(async(req,res)=>{const id=Number(req.params.eventId);if(!await attachmentAccess(req,id))return res.status(403).json({error:'Attachment access denied'});const r=await pool.query('SELECT id,name,size_bytes FROM calendar_reminder_attachments WHERE event_id=$1 ORDER BY id',[id]);res.json({attachments:r.rows});}));
 app.get('/api/calendar/events/:eventId/reminder-attachments/:attachmentId',authenticateJWT,requireRole('admin','teacher','observer'),wrap(async(req,res)=>{const id=Number(req.params.eventId);if(!await attachmentAccess(req,id))return res.status(403).json({error:'Attachment access denied'});const r=await pool.query('SELECT * FROM calendar_reminder_attachments WHERE event_id=$1 AND id=$2',[id,Number(req.params.attachmentId)]);const f=r.rows[0];if(!f)return res.status(404).json({error:'Attachment not found'});res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Content-Disposition',`attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`);res.type(f.mime_type).send(f.file_data);}));
 app.post('/api/calendar/events/:eventId/reminder-attachments',authenticateJWT,requireRole('admin'),(req,res,next)=>upload(req,res,e=>e?res.status(400).json({error:'Choose one supported file up to 10 MB.'}):next()),wrap(async(req,res)=>{
 const id=Number(req.params.eventId);if(!req.file?.size)return res.status(400).json({error:'Choose a nonempty PDF, Office document, spreadsheet, presentation, image, CSV or text file up to 10 MB.'});
 if(!await attachmentAccess(req,id))return res.status(404).json({error:'Event not found'});
 const client=await pool.connect();try{await client.query('BEGIN');await client.query('SELECT id FROM school_calendar_events WHERE id=$1 FOR UPDATE',[id]);const count=await client.query('SELECT COUNT(*)::integer AS count FROM calendar_reminder_attachments WHERE event_id=$1',[id]);if(count.rows[0].count>=5){await client.query('ROLLBACK');return res.status(400).json({error:'A notice can have up to five attachments.'})}
 const file=req.file;const ext=path.extname(file.originalname).toLowerCase();const mime=ext==='.pdf'?'application/pdf':['.jpg','.jpeg'].includes(ext)?'image/jpeg':ext==='.png'?'image/png':ext==='.gif'?'image/gif':ext==='.webp'?'image/webp':'application/octet-stream';
 await client.query('INSERT INTO calendar_reminder_attachments (event_id,name,mime_type,size_bytes,file_data) VALUES ($1,$2,$3,$4,$5)',[id,path.basename(file.originalname).slice(0,240),mime,file.size,file.buffer]);await client.query('UPDATE school_calendar_events SET reminder_revision=reminder_revision+1 WHERE id=$1',[id]);await client.query('COMMIT');res.status(201).json({success:true});}catch(e){await client.query('ROLLBACK');throw e}finally{client.release()}
 }));
 app.delete('/api/calendar/events/:eventId/reminder-attachments/:attachmentId',authenticateJWT,requireRole('admin'),wrap(async(req,res)=>{const r=await pool.query('DELETE FROM calendar_reminder_attachments WHERE event_id=$1 AND id=$2 RETURNING id',[Number(req.params.eventId),Number(req.params.attachmentId)]);if(!r.rows[0])return res.status(404).json({error:'Attachment not found'});await pool.query('UPDATE school_calendar_events SET reminder_revision=reminder_revision+1 WHERE id=$1',[Number(req.params.eventId)]);res.json({success:true});}));
 app.get('/api/calendar/reminders/due',authenticateJWT,requireRole('teacher','observer'),wrap(async(req,res)=>{
  const audience=await userAudience(req.user.id);if(!['bc_teacher','chinese_homeroom_teacher'].includes(audience))return res.json({reminders:[]});
  const r=await pool.query(`SELECT e.*,a.occurrence_key AS acknowledged_key FROM school_calendar_events e LEFT JOIN calendar_reminder_acknowledgements a ON a.event_id=e.id AND a.user_id=$1 WHERE e.ends_at>NOW() AND e.teacher_reminder->>'enabled'='true' AND e.teacher_reminder->'audiences' ? $2`,[req.user.id,audience]);
  const by=new Map();for(const e of r.rows){const due=dueReminder(e,e.teacher_reminder);if(!due)continue;const key=e.id+':'+due.occurrence_key;const old=by.get(key);by.set(key,{...e,...due,acknowledged:old?.acknowledged||e.acknowledged_key===due.occurrence_key});}
  res.json({reminders:[...by.values()].filter(e=>!e.acknowledged).sort((a,b)=>(a.kind==='final'?-1:1)-(b.kind==='final'?-1:1)||new Date(a.starts_at)-new Date(b.starts_at)).map(e=>({id:e.id,title:e.title,message:e.teacher_reminder.message,starts_at:e.starts_at,ends_at:e.ends_at,kind:e.kind,occurrence_key:e.occurrence_key,expires_at:e.expires_at}))});
 }));
 app.post('/api/calendar/reminders/:eventId/acknowledge',authenticateJWT,requireRole('teacher','observer'),wrap(async(req,res)=>{
  const audience=await userAudience(req.user.id),r=await pool.query('SELECT * FROM school_calendar_events WHERE id=$1',[Number(req.params.eventId)]),e=r.rows[0],due=e&&dueReminder(e,e.teacher_reminder);
  if(!due||!e.teacher_reminder.audiences.includes(audience)||due.occurrence_key!==req.body?.occurrence_key)return res.status(409).json({error:'This reminder has changed or expired. Refresh the notice.'});
  await pool.query('INSERT INTO calendar_reminder_acknowledgements (event_id,user_id,occurrence_key,kind) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING',[e.id,req.user.id,due.occurrence_key,due.kind]);res.json({success:true});
 }));
 app.get('/api/calendar/events/:eventId/teacher-reminder',authenticateJWT,requireRole('admin'),wrap(async(req,res)=>{
  const r=await pool.query('SELECT * FROM school_calendar_events WHERE id=$1',[Number(req.params.eventId)]),e=r.rows[0];if(!e)return res.status(404).json({error:'Event not found'});
  const teachers=await pool.query(`SELECT id,name,role,observer_relationship FROM users u WHERE COALESCE((to_jsonb(u)->>'is_active')::boolean,true)=true AND (role='teacher' OR (role='observer' AND observer_relationship='chinese_homeroom_teacher')) ORDER BY name`);
  const a=await pool.query(`SELECT a.*,u.name FROM calendar_reminder_acknowledgements a JOIN users u ON u.id=a.user_id WHERE event_id=$1 ORDER BY acknowledged_at DESC`,[e.id]);
  res.json({config:e.teacher_reminder,revision:e.reminder_revision,teachers:teachers.rows.filter(u=>e.teacher_reminder.audiences?.includes(calendarAudienceForUser(u))),acknowledgements:a.rows,current:dueReminder(e,e.teacher_reminder)});
 }));
 app.put('/api/calendar/events/:eventId/teacher-reminder',authenticateJWT,requireRole('admin'),wrap(async(req,res)=>{
  const id=Number(req.params.eventId),r=await pool.query('SELECT * FROM school_calendar_events WHERE id=$1',[id]);if(!r.rows[0])return res.status(404).json({error:'Event not found'});
  let config;try{config=validateConfig(req.body,r.rows[0]);}catch(e){return res.status(400).json({error:e.message});}
  await pool.query(`UPDATE school_calendar_events SET teacher_reminder=$2::jsonb,reminder_revision=CASE WHEN teacher_reminder=$2::jsonb THEN reminder_revision ELSE reminder_revision+1 END,updated_at=NOW() WHERE id=$1`,[id,JSON.stringify(config)]);res.json({success:true});
 }));
}
module.exports={registerCalendarReminders,validateConfig,dueReminder,leadDate,workingDay};
