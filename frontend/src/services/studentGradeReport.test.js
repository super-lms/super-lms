import test from 'node:test';
import assert from 'node:assert/strict';
import { studentReportRows, studentReportHtml } from './studentGradeReport.js';
test('student report preserves feedback, zero, EX and assignment scope', () => {
 const student={student_name:'<script>x</script>',current_percent:0,assignment_scores:[{assignment_id:1,score:0,feedback:'Line one\n<script>x</script>'},{assignment_id:2,score:null,rubric_selection:{excused:true}},{assignment_id:4,score:null,submission_status:'submitted'}]};
 const assignments=[{id:'1',title:'Test',points_possible:20},{id:2,title:'Excused'},{id:3,title:'Other cohort'},{id:4,title:'Pending'}];
 const rows=studentReportRows(student,assignments);assert.equal(rows.length,3);assert.equal(rows[0][2],0);assert.equal(rows[0][4],'0.0%');assert.equal(rows[1][2],'EX');assert.equal(rows[2][5],'Submitted — not graded');
 const html=studentReportHtml(student,assignments,'Course');assert(!html.includes('<script>'));assert(html.includes('&lt;script&gt;'));assert(html.includes('Line one\n'));assert(html.includes('Current course standing: 0.0%'));
});
