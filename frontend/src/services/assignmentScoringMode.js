export function isTeacherRubricAssignment(assignment) {
  return ['teacher_designed_rubric_ho', 'teacher_rubric_single_score'].includes(assignment?.scoring_method);
}

// Submission requirements control uploads, not the chosen grading method.
export function usesManualScoreEntry(assignment) {
  return !isTeacherRubricAssignment(assignment) && (assignment?.submission_required === false || assignment?.scoring_method === 'single_score_kdu');
}

export function teacherScorePayload(assignment, overrides, pointsEarned, overallScore) {
  const manual = !isTeacherRubricAssignment(assignment) && assignment?.submission_required === false;
  const explicitOverall = Object.prototype.hasOwnProperty.call(overrides, 'overallScore');
  return {
    ...((manual || explicitOverall) ? {pointsEarned: overrides.pointsEarned ?? pointsEarned, ...(manual ? {directPercentage:true} : {})} : {}),
    overallScore: manual || explicitOverall ? (overallScore === '' ? null : Number(overallScore)) : null,
  };
}
