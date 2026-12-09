import { useEffect, useRef, useState } from 'react';
import authFetch from '../services/authFetch';

export default function StudentClassTransfer({ sourceId, courses, students, loading, onTransferred }) {
  const [studentId,setStudentId]=useState('');
  const [targetId,setTargetId]=useState('');
  const [preview,setPreview]=useState(null);
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const generation=useRef(0);
  useEffect(()=>{generation.current++;setStudentId('');setTargetId('');setPreview(null);setMessage('');setBusy(false);},[sourceId]);
  const source=courses.find(c=>String(c.id)===String(sourceId));
  const master=Number(source?.master_course_id || source?.id);
  const targets=courses.filter(c=>Number(c.master_course_id||c.id)===master && String(c.id)!==String(sourceId));
  function change(setter,value){generation.current++;setter(value);setPreview(null);setMessage('');}
  async function submit(execute=false){
    const request=++generation.current;
    setBusy(true);setMessage('');
    try{
      const response=await authFetch(`/api/admin/student-transfers${execute?'':'/preview'}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sourceId:Number(sourceId),studentId:Number(studentId),targetId:Number(targetId),token:preview?.token})});
      const data=await response.json();
      if(request!==generation.current)return;
      if(!response.ok)throw Error(data.error||'Unable to transfer student.');
      if(execute){setPreview(null);setStudentId('');setMessage(`${data.message} Attendance entries moved: ${data.attendanceCount}. Transfer reference: ${data.id}.`);await onTransferred(sourceId);}
      else setPreview(data);
    }catch(error){if(request===generation.current){setPreview(null);setMessage(error.message);}}
    finally{if(request===generation.current)setBusy(false);}
  }
  return <details className="panel-subsection" style={{marginTop:12}}>
    <summary style={{cursor:"pointer",fontWeight:700}}>Transfer student to another class</summary>
    <p>Move a student between sections of the same master course. Shared marks, submissions, feedback and test attempts stay with the student. Attendance and report comments move with the enrolment; other courses and homeform stay unchanged.</p>
    <div style={{display:'flex',gap:12,flexWrap:'wrap',alignItems:'end'}}>
      <label>Student in {source?.title || 'selected class'}<select className="form-input" value={studentId} disabled={busy||loading} onChange={e=>change(setStudentId,e.target.value)}><option value="">Choose student</option>{students.map(s=><option key={s.id} value={s.id}>{s.name || s.email} — {s.email}</option>)}</select></label>
      <label>Destination class<select className="form-input" value={targetId} disabled={busy||loading} onChange={e=>change(setTargetId,e.target.value)}><option value="">Choose class</option>{targets.map(c=><option key={c.id} value={c.id}>{c.title}</option>)}</select></label>
      <button type="button" disabled={busy||loading||!studentId||!targetId} onClick={()=>submit(false)}>{busy?'Working…':'Preview transfer'}</button>
    </div>
    {!targets.length && <p>No other sections of this master course are available.</p>}
    {message && <p role="status">{message}</p>}
    {preview && <div style={{border:'1px solid #cbd5e1',padding:16,marginTop:16,borderRadius:8}}>
      <strong>{preview.student.name || preview.student.email}: {preview.source.title} → {preview.target.title}</strong>
      <p>{preview.sharedSubmissions} shared submission/grade records retained; {preview.attendanceCount} attendance entries, {preview.commentCount} report comment records and {preview.reportCardCount} saved report cards move to the destination. Saved report card contents keep their original labels.</p>
      {preview.newClassAssignments>0 && <p>The destination has {preview.newClassAssignments} class-only assignments. These will become available and may change the student’s calculated course standing.</p>}
      {preview.blockers.length>0 ? <div role="alert"><strong>Transfer needs review</strong><ul>{preview.blockers.map(b=><li key={b}>{b}</li>)}</ul></div> : <><p>Confirm to remove this student from {preview.source.title} and enrol them in {preview.target.title}. The transfer is recorded in the audit history.</p><button type="button" disabled={busy||loading} onClick={()=>submit(true)}>Confirm student transfer</button></>}
    </div>}
  </details>;
}
