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
