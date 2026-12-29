import {useEffect,useState} from 'react';
import authFetch from '../services/authFetch';
const beijingInput=value=>value?new Date(Date.parse(value)+8*3600000).toISOString().slice(0,16):'';
export default function ClassSubmissionClosure({classId,isMasterWorkspace=false}){
 const [data,setData]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[at,setAt]=useState('');
 useEffect(()=>{let active=true;setData(null);setError('');if(!classId)return;authFetch(`/api/classes/${classId}/submission-closure?scope=${isMasterWorkspace?'master':'cohort'}`).then(async r=>{const b=await r.json();if(!r.ok)throw Error(b.error||'Unable to load submission settings.');if(active){setData(b);setAt(beijingInput(b.own.closes_at));}}).catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[classId,isMasterWorkspace]);
 async function save(closed,closes_at){
  if(!window.confirm(`${closed?'Close all assignment submissions now':closes_at?'Schedule assignment submissions to close':'Reopen assignment submissions'} for ${data.course.title}${data.scope==='cohort'?' only':' and all linked cohorts'}? Existing work and marks will be preserved.`))return;
  setBusy(true);setError('');try{const r=await authFetch(`/api/classes/${classId}/submission-closure?scope=${isMasterWorkspace?'master':'cohort'}`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({closed,closes_at,scope:isMasterWorkspace?'master':'cohort'})});const b=await r.json();if(!r.ok)throw Error(b.error||'Unable to save submission settings.');setData(b);setAt(beijingInput(b.own.closes_at));}catch(e){setError(e.message)}finally{setBusy(false)}
 }
 if(!classId)return null;
 const inherited=data?.master&&(data.master.closed||(data.master.closes_at&&Date.parse(data.master.closes_at)<=Date.now()));
 return <section aria-label="Class assignment submission settings" style={{border:'1px solid #cbd5e1',borderRadius:12,padding:16,margin:'14px 0',background:'#f8fafc'}}>
  <h3 style={{marginTop:0}}>Assignment submissions</h3>
  {error&&<p role="alert">{error}</p>}
  {!data&&!error&&<p>Loading submission settings…</p>}
  {data&&<><p><strong>{data.course.title}</strong> — {data.scope==='cohort'?'this cohort only':'Master Class and all linked cohorts'}.</p>
   <p role="status"><strong>{data.effective_closed?'Submissions closed':'Submissions open'}</strong>{data.own.closes_at&&` · Closing time: ${new Date(data.own.closes_at).toLocaleString('en-GB',{timeZone:'Asia/Shanghai'})} Beijing time`}</p>
   {inherited&&<p>The Master Class is closed. Reopen it there before students in this cohort can submit. Opening this cohort does not override the Master Class.</p>}
   <button type="button" disabled={busy} onClick={()=>save(!data.own.closed,null)}>{busy?'Saving…':data.own.closed?'Reopen submissions':'Close all assignment submissions now'}</button>
   {(data.own.closes_at&&!data.own.closed)&&<button type="button" disabled={busy} onClick={()=>save(false,null)} style={{marginLeft:8}}>Clear closing time / reopen</button>}
   <div style={{marginTop:12}}><label>Last submission time (Beijing time)<input type="datetime-local" value={at} onChange={e=>setAt(e.target.value)} disabled={busy} style={{margin:'0 8px'}} /></label><button type="button" disabled={busy||!at} onClick={()=>save(false,`${at}:00+08:00`)}>Save closing time</button></div>
   <p style={{marginBottom:0,fontSize:13}}>Closure blocks student text, file and Read Aloud assignment submissions, including work with no due date or late permission. Existing submissions, marks and attendance are preserved. Reopening keeps individual assignment deadlines in effect.</p>
  </>}
 </section>;
}
