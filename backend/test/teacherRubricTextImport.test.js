const test = require('node:test');
const assert = require('node:assert/strict');
const {parseRubricTableText} = require('../server/teacherRubricTextImport');
const header='Criterion | 6 — Extending | 5 — Proficient | 4 — Competent | 3 — Minimally acceptable | 2 — Developing | 1 — Emerging';
const names=['Story Honour & Cultural Respect GROUP 10%', 'Themes & Wisdom Delivery GROUP 10%', 'Flow, Transitions & Ensemble Work GROUP 15%', 'Voice, Movement & Performance Skills INDIVIDUAL 40%', 'Collaboration & Preparation INDIVIDUAL 15%', 'Reflection INDIVIDUAL 10%'];
const row=(name,i)=>`${i+1}. ${name} | Strong ${i} | Good ${i} | Competent ${i} | Acceptable ${i} | Developing ${i} | Emerging ${i}`;
test('all six drama criteria survive including long individual criterion names and descending labels',()=>{
 const parsed=parseRubricTableText([header,...names.map(row)].join('\n'),'Drama');
 assert.equal(parsed.criteria.length,6);
 assert.deepEqual(parsed.criteria.map(c=>Number(c.weight)),[10,10,15,40,15,10]);
 assert.equal(parsed.criteria[3].descriptors.level_1,'Strong 3');
 assert.equal(parsed.criteria[3].descriptors.level_6,'Emerging 3');
 assert.equal(parsed.criteria[3].level_labels[0],'6 — Extending');
 assert.equal(parsed.criteria[3].level_labels[5],'1 — Emerging');
});
test('wrapped descriptions and repeated PDF page headers retain rows',()=>{
 const text=[header,row(names[0],0).replace('Strong 0','Strong\ncontinuation 0'),header,row(names[1],1)].join('\n');
 const parsed=parseRubricTableText(text);
 assert.equal(parsed.criteria.length,2);
 assert.equal(parsed.criteria[0].descriptors.level_1,'Strong continuation 0');
});
test('does not impose a six-criterion limit',()=>{
 assert.equal(parseRubricTableText([header,...Array.from({length:9},(_,i)=>row('Performance 10%',i))].join('\n')).criteria.length,9);
});
test('incomplete table rows produce a visible review warning rather than fabricated descriptors',()=>{
 const parsed=parseRubricTableText([header,row(names[0],0),'2. Voice | Missing cells'].join('\n'));
 assert.equal(parsed.criteria.length,1);assert.equal(parsed.warnings.length,1);
 assert.equal(parseRubricTableText('ordinary prose without a table'),null);
});
