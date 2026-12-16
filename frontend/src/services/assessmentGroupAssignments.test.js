import test from 'node:test'
import assert from 'node:assert/strict'
import { assignmentMatchesAssessmentGroup as matches, formatAllocationPercent } from './assessmentGroupAssignments.js'
test('each pathway assignment appears only in its assigned evidence tier', () => {
 const groups=[1,2,3].map(subcategory_id=>({category_id:10,subcategory_id}))
 const assignments=[{id:1,title:'Oral worksheet',category_id:10,subcategory_id:1},{id:2,title:'Keyword quiz',category_id:10,subcategory_id:2},{id:3,title:'Midterm',category_id:10,subcategory_id:3}]
 assert.deepEqual(groups.map(g=>assignments.filter(a=>matches(a,g)).map(a=>a.id)),[[1],[2],[3]])
 assert.equal(matches({category_id:11,subcategory_id:1},groups[0]),false)
 assert.equal(matches({category_id:10},groups[0]),false)
 assert.equal(matches({category_id:'10',subcategory_id:'2'},groups[1]),true)
})

test('allocation labels preserve saved precision without rounding or forced decimal places', () => {
 for (const [value, expected] of [[8.75,'8.75%'],[11.25,'11.25%'],[5.25,'5.25%'],[6.75,'6.75%'],[20,'20%'],['35.00','35%'],[0,'0%'],[null,'—']]) assert.equal(formatAllocationPercent(value),expected)
})
