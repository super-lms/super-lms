const jwt = require('jsonwebtoken');
const ACTIVE_USER_SQL="COALESCE((to_jsonb(u)->>'is_active')::boolean, TRUE)";
function createAccountActivity(pool) {
  let ready;
  async function ensure(){if(!ready)ready=pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE').catch(e=>{ready=null;throw e});return ready;}
  async function guard(req,res,next){
    const [scheme,token]=String(req.headers.authorization||'').split(' ');
    if(scheme!=='Bearer'||!token)return next();
    let user;try{user=jwt.verify(token,process.env.JWT_SECRET||'super-lms-development-secret-change-before-production')}catch{return next()}
    if(String(user.role).toLowerCase()!=='student')return next();
    try{const row=(await pool.query(`SELECT ${ACTIVE_USER_SQL} AS active FROM users u WHERE u.id=$1`,[user.id])).rows[0];
      if(!row||row.active===false)return res.status(403).json({success:false,code:'ACCOUNT_INACTIVE',error:'This student account is inactive. Contact the school administrator.'});
      return next();
    }catch(error){console.error('Account activity check failed:',error.message);return res.status(503).json({error:'Unable to check account status. Please retry.'})}
  }
  return {ensure,guard};
}
module.exports={ACTIVE_USER_SQL,createAccountActivity};
