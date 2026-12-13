import { useEffect, useRef, useState } from 'react';
import authFetch from '../services/authFetch';

export default function StudentClassTransfer({ sourceId, courses, students, loading, onTransferred }) {
  const [studentId,setStudentId]=useState('');
  const [targetId,setTargetId]=useState('');
  const [mapping,setMapping]=useState({});
  const [preview,setPreview]=useState(null);
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const generation=useRef(0);
  useEffect(()=>{generation.current++;setStudentId('');setTargetId('');setPreview(null);setMapping({});setMessage('');setBusy(false);},[sourceId]);
  const source=courses.find(c=>String(c.id)===String(sourceId));
  const master=Number(source?.master_course_id || source?.id);
  const targets=courses.filter(c=>Number(c.master_course_id||c.id)===master && String(c.id)!==String(sourceId));
  function change(setter,value){generation.current++;setter(value);setMapping({});setPreview(null);setMessage('');}
  async function submit(execute=false){
    const request=++generation.current;
    setBusy(true);setMessage('');
    try{
      const response=await authFetch(`/api/admin/student-transfers${execute?'':'/preview'}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sourceId:Number(sourceId),studentId:Number(studentId),targetId:Number(targetId),mapping,token:preview?.token})});
      const data=await response.json();
      if(request!==generation.current)return;
      if(!response.ok)throw Error(data.error||'Unable to transfer student.');
      if(execute){setPreview(null);setStudentId('');setMessage(`${data.message} Attendance entries moved: ${data.attendanceCount}. Assignment records carried forward: ${data.mappedRecords || 0}. Transfer reference: ${data.id}.`);await onTransferred(sourceId);}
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
      {preview.assignmentMatches?.length>0 && <section><h3>Match class-only assignments</h3><p>Unique matching names are selected automatically. Shared Master Class marks stay with the student automatically. Only change a match if needed; changes require Review assignment matches. Saved marks, including zero and EX, carry forward. Assignments without records stay blank for the teacher to mark later. Existing destination records are never overwritten.</p>{preview.assignmentMatches.map(m=><div key={m.sourceId} style={{padding:10,borderBottom:'1px solid #e2e8f0'}}><label><strong>{m.sourceTitle}</strong>{m.automatic && <span> — Matched automatically by name</span>} — {m.hasRecords ? `${m.recordCount} saved record(s): ${m.marks.join(', ')}` : 'No saved record; can stay blank'}<select className="form-input" value={mapping[m.sourceId] ?? m.targetId ?? ''} disabled={busy} onChange={e=>{setMapping(current=>({...current,[m.sourceId]:e.target.value}));setPreview(current=>({...current,matchesChanged:true}));}}><option value="">{m.hasRecords?'Choose matching assignment':'Leave blank'}</option>{preview.assignmentTargets.map(t=><option key={t.id} value={t.id}>{t.title}{t.id===m.suggestedId?' (same title)':''}</option>)}</select></label></div>)}<button type="button" disabled={busy} onClick={()=>submit(false)}>Review assignment matches</button></section>}
      {preview.matchesChanged ? <p role="status">Review assignment matches before confirming the transfer.</p> : preview.blockers.length>0 ? <div role="alert"><strong>Transfer needs review</strong><ul>{preview.blockers.map(b=><li key={b}>{b}</li>)}</ul></div> : <><p>Confirm to remove this student from {preview.source.title} and enrol them in {preview.target.title}. The transfer is recorded in the audit history.</p><button type="button" disabled={busy||loading} onClick={()=>submit(true)}>Confirm student transfer</button></>}
    </div>}
  </details>;
}
