// A saved zero is a mark. Feedback or an empty rubric alone is not a mark.
export function hasRecordedGrade(row) {
  if (row?.rubric_selection?.excused === true) return true;
  if (row?.score !== null && row?.score !== undefined && String(row.score).trim() !== '') return true;
  if (String(row?.grade || '').trim()) return true;
  const rubric = row?.rubric_selection || {};
  return ['overallScore', 'overall_score', 'DO', 'KNOW', 'UNDERSTAND', 'doScore', 'knowScore', 'understandScore', 'do_score', 'know_score', 'understand_score']
    .some(key => rubric[key] !== null && rubric[key] !== undefined && String(rubric[key]).trim() !== '' && Number.isFinite(Number(rubric[key])));
}

export function studentWorkStatus(row) {
  if (row?.rubric_selection?.excused === true) return 'Excused';
  if (hasRecordedGrade(row)) return 'Graded';
  if (row?.submission_status === 'Submitted') return 'Awaiting grading';
  if (row?.submission_status === 'Awaiting approval') return 'Awaiting approval';
  if (row?.submission_status === 'Declined') return 'Declined';
  return 'Not submitted';
}

// Continue in course order after the current assignment, wrapping once.
export function nextUngradedAssignment(reports, studentId, currentAssignmentId) {
  const current = reports.findIndex(report => String(report.assignment.id) === String(currentAssignmentId));
  const ordered = current < 0 ? reports : [...reports.slice(current + 1), ...reports.slice(0, current)];
  return ordered.find(report => {
    if (String(report.assignment.id) === String(currentAssignmentId)) return false;
    const row = report.rows.find(row => String(row.student_user_id) === String(studentId));
    return row && studentWorkStatus(row) === 'Awaiting grading';
  }) || null;
}

export async function loadStudentWorkReports(fetcher, courseId, sectionId) {
  const response = await fetcher('/api/assignments');
  if (!response.ok) throw new Error('Could not refresh the assignment list.');
  const all = await response.json();
  if (!Array.isArray(all)) throw new Error('Invalid assignment response.');
  const assignments = all.filter(a => String(a.class_id) === String(courseId) && (sectionId === 'all' || !a.cohort_id || String(a.cohort_id) === String(sectionId)));
  const reports = new Array(assignments.length);
  let next = 0;
  await Promise.all(Array.from({length:Math.min(3, assignments.length)}, async () => {
    while (next < assignments.length) {
      const index = next++;
      const res = await fetcher(`/api/assignments/${assignments[index].id}/gradebook?sectionId=${encodeURIComponent(sectionId)}`);
      if (!res.ok) throw new Error(`Could not refresh ${assignments[index].title}.`);
      const report = await res.json();
      if (!report.assignment || !Array.isArray(report.rows)) throw new Error('Invalid student work response.');
      reports[index] = report;
    }
  }));
  return reports;
}
