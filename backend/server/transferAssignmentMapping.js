const fail = message => Object.assign(new Error(message), {status:409});
async function assignmentMapping(db, assignments, student, sourceId, targetId, requested = {}) {
  if (!requested || typeof requested !== 'object' || Array.isArray(requested)) throw fail('Review the assignment matches.');
  const sources=assignments.filter(a=>Number(a.cohort_id)===sourceId), targets=assignments.filter(a=>a.cohort_id==null || Number(a.cohort_id)===targetId);
  const ids=assignments.map(a=>a.id);
  const rows=ids.length?(await db.query(`SELECT * FROM submissions WHERE assignment_id=ANY($1::int[]) AND (student_id=$2 OR (student_id IS NULL AND LOWER(BTRIM(student_email))=LOWER(BTRIM($3)))) ORDER BY id`,[ids,student.id,student.email])).rows:[];
  const blockers=[], used=new Set();
  for(const key of Object.keys(requested)) if(!sources.some(a=>String(a.id)===key)) throw fail('An assignment match is no longer valid. Preview again.');
  const matches=sources.map(a=>{
    const records=rows.filter(r=>Number(r.assignment_id)===Number(a.id));
    const titleKey=value=>String(value || '').trim().replace(/\s+/g,' ').toLowerCase();
    const candidates=targets.filter(t=>titleKey(t.title)===titleKey(a.title));
    const automatic=records.length>0 && !Object.hasOwn(requested,a.id) && candidates.length===1;
    const destinationId=automatic ? Number(candidates[0].id) : Number(requested[a.id])||null;
    const target=targets.find(t=>Number(t.id)===destinationId);
    if(destinationId&&!target) blockers.push(`Choose a valid destination for ${a.title}.`);
    if(destinationId&&used.has(destinationId))blockers.push('Two source assignments cannot be matched to the same destination.');
    if(destinationId)used.add(destinationId);
    if(records.length&&!destinationId)blockers.push(`Match ${a.title} before transferring its saved work or mark.`);
    if(destinationId&&rows.some(r=>Number(r.assignment_id)===destinationId))blockers.push(`${target?.title || 'Destination assignment'} already has a record for this student. No record will be overwritten.`);
    return {automatic,sourceId:a.id,sourceTitle:a.title,targetId:destinationId,hasRecords:records.length>0,recordCount:records.length,marks:records.map(r=>r.rubric_selection?.excused===true || r.grade==='EX' ? 'EX' : r.score==null ? 'Ungraded' : `${Number(r.score)}%`),suggestedId:candidates.length===1?candidates[0].id:null};
  });
  return {matches,targets:targets.map(a=>({id:a.id,title:a.title})),blockers,rows};
}
async function applyAssignmentMapping(db, plan, targetId) {
  // Retain submission IDs: uploaded work and feedback stay linked to the same records.
  const columns=(await db.query(`SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='submissions'`)).rows.map(r=>r.column_name);
  const linked=(await db.query(`SELECT DISTINCT rel.relname AS table_name FROM pg_class rel JOIN pg_namespace ns ON ns.oid=rel.relnamespace JOIN pg_attribute a ON a.attrelid=rel.oid AND a.attname='submission_id' JOIN pg_constraint fk ON fk.conrelid=rel.oid AND fk.contype='f' AND fk.confrelid='submissions'::regclass AND a.attnum=ANY(fk.conkey) WHERE ns.nspname=current_schema() AND EXISTS(SELECT 1 FROM pg_attribute x WHERE x.attrelid=rel.oid AND x.attname='assignment_id' AND NOT x.attisdropped)`)).rows;
  let moved=0;
  for(const match of plan.matches.filter(m=>m.targetId&&m.hasRecords)) {
    const destination=(await db.query('SELECT * FROM assignments WHERE id=$1',[match.targetId])).rows[0];
    for(const row of plan.rows.filter(r=>Number(r.assignment_id)===Number(match.sourceId))) {
      const updates=['assignment_id=$1'],params=[match.targetId];
      if(columns.includes('course_id')){params.push(targetId);updates.push(`course_id=$${params.length}`)}
      if(columns.includes('assignment_title')){params.push(destination.title);updates.push(`assignment_title=$${params.length}`)}
      if(columns.includes('rubric_selection')) {
        const original=row.rubric_selection || {};
        const rubric={overallScore:row.score,excused:original.excused===true || row.grade==='EX',notSubmitted:original.notSubmitted===true,transferredFrom:{assignmentId:match.sourceId,submissionId:row.id,rubric:original}};
        const possible=Number(destination.points_possible);
        if(row.score!=null&&possible>0)rubric.pointsEarned=Number(row.score)*possible/100;
        params.push(JSON.stringify(rubric));updates.push(`rubric_selection=$${params.length}::jsonb`);
      }
      params.push(row.id);await db.query(`UPDATE submissions SET ${updates.join(',')} WHERE id=$${params.length}`,params);
      for(const {table_name} of linked) {
        // Names come only from the database catalog and are quoted as identifiers.
        const table='"'+table_name.replaceAll('"','""')+'"';
        await db.query(`UPDATE ${table} SET assignment_id=$1 WHERE submission_id=$2 AND assignment_id=$3`,[match.targetId,row.id,match.sourceId]);
      }
      moved++;
    }
  }
  return moved;
}
module.exports={assignmentMapping,applyAssignmentMapping};
