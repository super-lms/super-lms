import test from 'node:test';
import assert from 'node:assert/strict';
import { isTeacherRubricAssignment, usesManualScoreEntry, teacherScorePayload } from './assignmentScoringMode.js';

test('both teacher rubric modes remain rubric grading regardless of upload requirements', () => {
 for (const scoring_method of ['teacher_designed_rubric_ho','teacher_rubric_single_score']) {
  for (const submission_required of [false,true]) {
   const assignment={scoring_method,submission_required};
   assert.equal(isTeacherRubricAssignment(assignment),true);
   assert.equal(usesManualScoreEntry(assignment),false);
   assert.deepEqual(teacherScorePayload(assignment,{},'', ''),{overallScore:null});
  }
 }
});
test('ordinary no-upload marks still use points and direct percentages', () => {
 const assignment={scoring_method:'rubric',submission_required:false};
 assert.equal(usesManualScoreEntry(assignment),true);
 assert.deepEqual(teacherScorePayload(assignment,{},0,0),{pointsEarned:0,directPercentage:true,overallScore:0});
 assert.equal(usesManualScoreEntry({scoring_method:'single_score_kdu',submission_required:true}),true);
 assert.equal(usesManualScoreEntry({scoring_method:'rubric',submission_required:true}),false);
});
test('explicit missing-work and manual mark overrides remain possible', () => {
 assert.deepEqual(teacherScorePayload({scoring_method:'teacher_rubric_single_score',submission_required:false},{overallScore:0,pointsEarned:0},'',0),{pointsEarned:0,overallScore:0});
});
