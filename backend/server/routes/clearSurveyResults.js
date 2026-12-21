function registerClearSurveyResults(router, pool, admin, isId) {
 router.post('/clear-results', ...admin, async (req,res,next) => {
  const {id, confirmationTitle, expectedCount} = req.body;
  if(!isId(id) || !Number.isInteger(expectedCount) || expectedCount < 0) return res.status(400).json({error:'Select a survey and refresh its response count.'});
  let client;
  try {
   client=await pool.connect(); await client.query('BEGIN');
   // Serializes clearing against submissions, whose transaction holds FOR SHARE.
   const result=await client.query('SELECT id,title FROM school_surveys WHERE id=$1 AND school_id IS NOT DISTINCT FROM $2 FOR UPDATE',[id,req.schoolId]);
   if(!result.rows.length){await client.query('ROLLBACK');return res.status(404).json({error:'Survey unavailable'});}
   if(confirmationTitle!==result.rows[0].title){await client.query('ROLLBACK');return res.status(400).json({error:'Type the survey title exactly to confirm.'});}
   const count=await client.query('SELECT COUNT(*)::INTEGER AS count FROM school_survey_responses WHERE survey_id=$1',[id]);
   if(count.rows[0].count!==expectedCount){await client.query('ROLLBACK');return res.status(409).json({error:'Responses have changed. Refresh and review the count before clearing.'});}
   const removed=await client.query('DELETE FROM school_survey_responses WHERE survey_id=$1',[id]);
   await client.query('COMMIT');res.set('Cache-Control','no-store').json({ok:true,deletedCount:removed.rowCount});
  }catch(e){if(client)await client.query('ROLLBACK').catch(()=>{});next(e);}finally{client?.release();}
 });
}
module.exports={registerClearSurveyResults};
