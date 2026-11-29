import test from 'node:test';
import assert from 'node:assert/strict';
import { hasRecordedGrade, studentWorkStatus } from './studentWorkQueue.js';

test('submitted work without a mark is awaiting grading, including feedback-only rows', () => {
  for (const rubric_selection of [null, {}, {source:'teacher_rubric_single_score'}]) {
    assert.equal(studentWorkStatus({submission_status:'Submitted',score:null,feedback:'Review this',rubric_selection}), 'Awaiting grading');
  }
});
test('zero marks, rubric zero and excuses are not ungraded work', () => {
  for (const row of [{score:0}, {score:'0'}, {rubric_selection:{overallScore:0}}, {rubric_selection:{DO:0}}, {rubric_selection:{excused:true}}]) {
    assert.equal(hasRecordedGrade(row),true);
    assert.notEqual(studentWorkStatus({...row, submission_status:'Submitted'}),'Awaiting grading');
  }
});
test('missing, held and declined submissions do not enter the grading queue', () => {
  for (const [submission_status, status] of [['None','Not submitted'], ['Awaiting approval','Awaiting approval'], ['Declined','Declined']]) {
    assert.equal(studentWorkStatus({submission_status,score:null}),status);
  }
});
