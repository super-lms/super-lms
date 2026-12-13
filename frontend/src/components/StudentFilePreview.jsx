import { useEffect, useRef, useState } from 'react';
import { beijingDateTime, displayAssignmentTime } from '../services/assignmentTime.js';
import { filePreviewAccess } from '../services/studentFilePreview.js';
export default function StudentFilePreview({ href, name, mimeType = '', published = true, availableFrom = null, audience = 'Selected class', draft = false }) {
  const [open, setOpen] = useState(false), [time, setTime] = useState('');
  const dialog = useRef(null), trigger = useRef(null);
  useEffect(() => { if (!open) return; dialog.current?.showModal(); return () => dialog.current?.close(); }, [open]);
  const access = filePreviewAccess({ published, availableFrom }, time);
  const safe = /^(https?:\/\/|\/)/i.test(href || '');
  const pdf = mimeType === 'application/pdf' || /\.pdf(?:[?#]|$)/i.test(href || '') || /\.pdf$/i.test(name || '');
  const picture = /^image\//.test(mimeType) || /\.(png|jpe?g|gif|webp)$/i.test(name || '');
  function close() { setOpen(false); trigger.current?.focus(); }
  return <><button ref={trigger} type="button" onClick={() => {setTime('');setOpen(true)}}>Preview as Student</button>{open && <dialog ref={dialog} onCancel={close} onClose={() => setOpen(false)} aria-labelledby="student-file-preview-title" style={{width:'min(1000px,94vw)',maxHeight:'92vh',padding:24,border:'1px solid #cbd5e1',borderRadius:14,color:'#172033'}}>
    <div style={{display:'flex',justifyContent:'space-between',gap:16}}><h2 id="student-file-preview-title" style={{margin:0}}>Student file preview</h2><button type="button" autoFocus onClick={close}>Close preview</button></div>
    <p><strong>{name}</strong></p><p>Visible to: {audience}</p>
    {draft && <p>This preview includes your current settings. Save the assignment to apply changes for students.</p>}
    <label>Preview at date and time in Beijing <input type="datetime-local" value={time} onChange={e=>setTime(e.target.value)}/></label> <button type="button" onClick={()=>setTime(beijingDateTime(new Date().toISOString()))}>Use current time</button>
    <p role="status"><strong>{access.label}</strong>{availableFrom ? ` · Opens ${displayAssignmentTime(availableFrom)}` : ''}</p>
    <p style={{fontSize:13}}>A due date does not close file access. This preview does not change permissions or submit work.</p>
    <section style={{border:'1px solid #dbe4ee',padding:16,borderRadius:10,marginBottom:16}}><h3 style={{marginTop:0}}>What you are sharing</h3><p>{name} · {audience}</p>{safe && (pdf ? <iframe title={`Teacher copy of ${name}`} src={`${href}${href.includes('?')?'&':'?'}view=1`} style={{width:'100%',height:'36vh',border:0}}/> : picture ? <img src={href} alt={`Teacher copy of ${name}`} style={{maxWidth:'100%',maxHeight:'36vh'}}/> : <p><a href={href} target="_blank" rel="noreferrer">Open the file you are sharing</a> — this format needs its own viewer.</p>)}</section>
    <h3>What the student sees</h3>
    {access.visible ? <section style={{border:'1px solid #dbe4ee',padding:16,borderRadius:10}}><h3 style={{marginTop:0}}>{name}</h3>{safe ? <>{pdf ? <iframe title={`Student preview of ${name}`} src={`${href}${href.includes('?')?'&':'?'}view=1`} style={{width:'100%',height:'48vh',border:0}}/> : picture ? <img src={href} alt={name} style={{maxWidth:'100%',maxHeight:'48vh'}}/> : <p>This file opens in a separate viewer or downloads to the device; an inline preview is unavailable for this format.</p>}<p><a href={href} target="_blank" rel="noreferrer">Open file</a> · <a href={href} download={name || true}>Download to Device</a></p></> : <p>No safe file link is available.</p>}</section> : <p>The student cannot see or open this file at the selected time.</p>}
  </dialog>}</>;
}
