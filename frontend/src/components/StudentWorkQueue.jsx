import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import authFetch from '../services/authFetch';
import { studentWorkStatus } from '../services/studentWorkQueue';
import { FormattedText } from './RichText.jsx';

const control = { padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: 8, font: 'inherit', background: 'white' };

export default function StudentWorkQueue({ courseId, sectionId, assignments, initialStudentId = '', currentAssignmentId = '' }) {
  const navigate = useNavigate();
  const [reports, setReports] = useState([]);
  const [studentId, setStudentId] = useState(initialStudentId);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('Awaiting grading');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const assignmentIds = assignments?.map(a => a.id).join(',');

  useEffect(() => { setStudentId(initialStudentId); setSearch(''); }, [courseId, sectionId, initialStudentId]);
  useEffect(() => {
    let cancelled = false;
    setReports([]); setError(''); setLoading(true);
    async function load() {
      let list = assignments;
      if (!list) {
        const res = await authFetch('/api/assignments');
        if (!res.ok) throw new Error('Could not load course assignments.');
        list = await res.json();
        if (!Array.isArray(list)) throw new Error('Invalid assignment response.');
        list = list.filter(a => String(a.class_id) === String(courseId) && (sectionId === 'all' || !a.cohort_id || String(a.cohort_id) === String(sectionId)));
      }
      const results = new Array(list.length);
      let next = 0;
      // Bound requests so a large course does not flood the server.
      await Promise.all(Array.from({length: Math.min(3, list.length)}, async () => {
        while (next < list.length && !cancelled) {
          const index = next++;
          const res = await authFetch(`/api/assignments/${list[index].id}/gradebook?sectionId=${encodeURIComponent(sectionId)}`);
          if (!res.ok) throw new Error(`Could not load ${list[index].title}. Refresh to retry.`);
          const data = await res.json();
          if (!Array.isArray(data.rows)) throw new Error('Invalid student work response.');
          results[index] = data;
        }
      }));
      if (!cancelled) setReports(results);
    }
    load().catch(e => { if (!cancelled) setError(e.message); }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  // Only assignment membership matters; count changes must not restart requests.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [courseId, sectionId, assignmentIds, revision]);

  const students = useMemo(() => {
    const found = new Map();
    reports.forEach(report => report.rows.forEach(row => found.set(String(row.student_user_id), row)));
    return [...found.values()].sort((a,b) => String(a.student_name || a.student_email).localeCompare(String(b.student_name || b.student_email)));
  }, [reports]);
  const visibleStudents = students.filter(s => `${s.student_name} ${s.student_email}`.toLowerCase().includes(search.toLowerCase()));
  const work = reports.flatMap(report => {
    const row = report.rows.find(r => String(r.student_user_id) === studentId);
    return row ? [{ assignment: report.assignment, row, status: studentWorkStatus(row) }] : [];
  });
  const pending = work.filter(item => item.status === 'Awaiting grading');
  const visibleWork = work.filter(item => filter === 'All assignments' || item.status === filter);
  function openWork(item) {
    const query = new URLSearchParams({ sectionId, studentId, studentEmail: item.row.student_email, studentWorkCourse: String(courseId) });
    navigate(`/assignments/${item.assignment.id}/grade?${query}`);
  }
  return <section style={{ border: '1px solid #cbd5e1', borderRadius: 12, padding: 16, marginBottom: 18, background: '#f8fafc' }} aria-label="Grade one student">
    <h2 style={{ margin: '0 0 8px', fontSize: '1.2rem' }}>Grade One Student</h2>
    <p style={{ margin: '0 0 12px' }}>Choose a student, then preview and grade their submitted work in SpeedGrader. Save your marks before opening another assignment.</p>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
      <input aria-label="Find student by name or email" placeholder="Find name or email" value={search} onChange={e => setSearch(e.target.value)} style={control} />
      <select aria-label="Student to grade" value={studentId} onChange={e => setStudentId(e.target.value)} style={{...control, maxWidth: '100%'}} disabled={loading || !!error}>
        <option value="">Select student</option>
        {students.filter(s => visibleStudents.includes(s) || String(s.student_user_id) === studentId).map(s => <option key={s.student_user_id} value={s.student_user_id}>{s.student_name || s.student_email} — {s.student_email}</option>)}
      </select>
      <select aria-label="Student work status" value={filter} onChange={e => setFilter(e.target.value)} style={control}>
        {['Awaiting grading','All assignments','Not submitted','Awaiting approval','Graded','Excused','Declined'].map(s => <option key={s}>{s}</option>)}
      </select>
      <button type="button" style={control} onClick={() => setRevision(v => v + 1)} disabled={loading}>Refresh work</button>
    </div>
    {loading ? <p role="status">Loading course submissions…</p> : error ? <p role="alert">{error}</p> : studentId ? <>
      <p role="status">{pending.length} submitted assignment{pending.length === 1 ? '' : 's'} awaiting grading · {work.filter(w => w.status === 'Not submitted').length} not submitted</p>
      {!visibleWork.length && <p>No assignments match this status for this student.</p>}
      <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 6 }}>
        {visibleWork.map(item => <div key={item.assignment.id} style={{border:'1px solid #d7dce5',borderRadius:8,padding:10,minWidth:230,maxWidth:350,background:'white',flexShrink:0}}>
          <strong>{item.assignment.title}</strong>
          <div style={{margin:'6px 0'}}>{item.status}{String(item.assignment.id) === String(currentAssignmentId) ? ' · Open below' : ''}</div>
          {item.row.content && <details><summary>Preview written response</summary><div style={{maxHeight:160,overflow:'auto'}}><FormattedText value={item.row.content} /></div></details>}
          <button type="button" style={{...control,marginTop:8}} onClick={() => openWork(item)}>Preview files &amp; grade</button>
        </div>)}
      </div>
    </> : !loading && !error ? <p>Select a student to see their work.</p> : null}
  </section>;
}
