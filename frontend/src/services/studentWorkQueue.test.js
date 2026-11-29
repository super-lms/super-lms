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

import { nextUngradedAssignment, loadStudentWorkReports } from './studentWorkQueue.js';
const report = (id, studentId, status = 'Submitted', score = null) => ({assignment:{id}, rows:[{student_user_id:studentId,submission_status:status,score}]});
test('next assignment stays with the student and skips saved zeros, missing and held work', () => {
  const reports = [report(1,7), report(2,7,'Submitted',0), report(3,7,'None'), report(4,7,'Awaiting approval'),report(5,8),report(6,7)];
  assert.equal(nextUngradedAssignment(reports,7,1).assignment.id,6);
});
test('next assignment wraps once and excludes current assignment even if response is stale', () => {
  assert.equal(nextUngradedAssignment([report(1,7),report(2,7)],7,2).assignment.id,1);
  assert.equal(nextUngradedAssignment([report(1,7)],7,1),null);
});
test('reports refresh respects course and cohort and propagates server failures', async () => {
  const calls=[];
  const fetcher=async path => {
    calls.push(path);
    if(path==='/api/assignments') return {ok:true,json:async()=>[{id:1,class_id:5},{id:2,class_id:5,cohort_id:12},{id:3,class_id:5,cohort_id:13},{id:4,class_id:6}]};
    return {ok:true,json:async()=>report(path.includes('/1/')?1:2,7)};
  };
  const reports=await loadStudentWorkReports(fetcher,5,12);
  assert.deepEqual(reports.map(r=>r.assignment.id),[1,2]);
  assert.equal(calls.length,3);
  await assert.rejects(loadStudentWorkReports(async path => path==='/api/assignments' ? {ok:true,json:async()=>[{id:1,class_id:5}]} : {ok:false},5,12),/Could not refresh/);
});
