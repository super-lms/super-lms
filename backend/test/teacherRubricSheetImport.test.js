const test=require('node:test');const assert=require('node:assert/strict');
const {rowsToRubric}=require('../server/teacherRubricSheetImport');
const labels=['Emerging (1)','Developing (2)','Minimally Acceptable (3)','Competent (4)','Proficient (5)','Extending (6)'];
test('seven long criterion names and the source headings survive Excel import',()=>{
 const rows=[['Wisdom Poster Rubric'],['Criterion & Key Question',...labels],...Array.from({length:7},(_,i)=>[`${i+1}. ${'Long criterion question '.repeat(9)}`,...labels.map((l,n)=>`${i}: descriptor for ${n+1}`)])];
 const r=rowsToRubric(rows);assert.equal(r.criteria.length,7);assert.deepEqual(r.level_labels,labels);
 assert.equal(r.criteria[0].descriptors.level_1,'0: descriptor for 1');assert.equal(r.criteria[0].descriptors.level_6,'0: descriptor for 6');
});
test('descending numbered headings move together with their descriptors',()=>{
 const r=rowsToRubric([['Criterion',...labels.toReversed()],['Voice',...['six','five','four','three','two','one']]]);
 assert.deepEqual(r.level_labels,labels);assert.equal(r.criteria[0].descriptors.level_1,'one');assert.equal(r.criteria[0].descriptors.level_6,'six');
});
test('ambiguous numbered headings fail rather than guess the score mapping',()=>{
 assert.throws(()=>rowsToRubric([['Criterion','Level 1','Level 1','Level 3','Level 4'],['Voice','a','b','c','d']]),/each numbered level/);
});
