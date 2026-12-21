import { getEarnedPoints, getPointsPossible, isExcusedMark } from './gradebookMarks.js';
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
export function studentReportRows(student, assignments) {
  return assignments.flatMap(assignment => {
    const mark = (student.assignment_scores || []).find(item => String(item.assignment_id) === String(assignment.id));
    if (!mark) return []; // Do not report assignments outside this student's cohort.
    const points = getEarnedPoints(assignment, mark);
    const excused = isExcusedMark(mark);
    return [[assignment.title || 'Untitled Assignment', assignment.due_date ? String(assignment.due_date).slice(0,10) : '—', points === '' ? '—' : points, getPointsPossible(assignment), excused || mark.score == null || mark.score === '' ? '—' : `${Number(mark.score).toFixed(1)}%`, excused ? 'Excused' : mark.score != null && mark.score !== '' ? 'Graded' : ({submitted:'Submitted — not graded',not_submitted:'Not submitted',no_submission_required:'No submission required',declined:'Declined',awaiting_approval:'Awaiting approval'}[mark.submission_status] || 'Not graded'), mark.feedback || '']];
  });
}
export const studentReportHeaders = ['Assignment','Due date','Points earned','Points possible','Percentage','Status','Teacher feedback'];
export function studentReportHtml(student, assignments, courseTitle) {
 const percent = student.current_percent;
 const standing = percent == null || percent === '' || !Number.isFinite(Number(percent)) ? 'Not graded' : `${Number(percent).toFixed(1)}%`;
 return `<!doctype html><html><head><meta charset="utf-8"><title>${escape(student.student_name)} — Grade report</title><style>@page{size:A4 landscape;margin:12mm}body{font:12px Arial,sans-serif;color:#111;margin:20px}h1{font-size:21px}table{border-collapse:collapse;width:100%;table-layout:fixed}th,td{border:1px solid #bbb;padding:7px;vertical-align:top;overflow-wrap:anywhere;white-space:pre-wrap}th{background:#eee;text-align:left}thead{display:table-header-group}th:first-child{width:22%}th:last-child{width:30%}button{padding:9px;margin-bottom:15px}@media print{body{margin:0}button{display:none}}</style></head><body><button onclick="window.print()">Print / Save PDF</button><h1>Student Grade Report</h1><p><strong>${escape(student.student_name)}</strong> — ${escape(student.student_email)}</p><p>${escape(courseTitle)}<br>Current course standing: ${escape(standing)}</p><p>Saved marks and written feedback. Blank feedback means no written comment was recorded. Unsaved edits are not included.</p><table><thead><tr>${studentReportHeaders.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${studentReportRows(student,assignments).map(row=>`<tr>${row.map(v=>`<td>${escape(v)}</td>`).join('')}</tr>`).join('')}</tbody></table></body></html>`;
}
