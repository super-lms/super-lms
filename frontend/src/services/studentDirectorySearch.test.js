import test from 'node:test'
import assert from 'node:assert/strict'
import { matchesStudentSearch } from './studentDirectorySearch.js'
test('homeroom search finds account names and directory aliases in either word order', () => {
  const alex = {student_name:'Alex Zhang hengyi', search_names:'Alex Zhang hengyi Ethan User', student_email:'18858850557@163.com', current_homeform:'10C'}
  for (const query of ['Alex', 'Alex Zhang Hengyi', '  hengyi   ALEX ', 'Ethan User', '18858850557', '10C']) assert.equal(matchesStudentSearch(alex,query),true,query)
  assert.equal(matchesStudentSearch(alex,'Alex Yan'),false)
  assert.equal(matchesStudentSearch(alex,'   '),true)
})
