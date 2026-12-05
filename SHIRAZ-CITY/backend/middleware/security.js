const crypto = require('crypto');
const { query } = require('../config/db');
async function requireAuth(req,res,next){ if(!req.session.userId) return res.status(401).json({error:'برای ادامه وارد حساب شوید.'}); try{const r=await query("SELECT 1 FROM users WHERE id=$1 AND status='active'",[req.session.userId]);if(!r.rowCount){req.session.destroy(()=>{});return res.status(401).json({error:'نشست معتبر نیست؛ دوباره وارد شوید.'})}next()}catch(e){next(e)} }
async function requireAdmin(req,res,next){
 try { const r=await query('SELECT a.role,a.is_active FROM admins a JOIN users u ON u.id=a.user_id WHERE a.user_id=$1 AND u.status=\'active\'', [req.session.userId]);
 if(!r.rowCount || !r.rows[0].is_active) return res.status(403).json({error:'دسترسی مدیریتی ندارید.'});
 req.admin=r.rows[0]; next(); } catch(e){ next(e); }
}
function requireOwner(req,res,next){if(req.admin?.role!=='owner')return res.status(403).json({error:'این عملیات فقط در اختیار Owner است.'});next();}
function requirePermission(code){return async(req,res,next)=>{try{if(req.admin?.role==='owner')return next();const r=await query('SELECT 1 FROM admins a JOIN admin_permissions ap ON ap.admin_user_id=a.user_id JOIN permissions p ON p.id=ap.permission_id WHERE a.user_id=$1 AND p.code=$2 AND a.is_active=true',[req.session.userId,code]);if(!r.rowCount)return res.status(403).json({error:'مجوز انجام این عملیات را ندارید.'});next()}catch(e){next(e)}}}
function csrf(req,res,next){if(['GET','HEAD','OPTIONS'].includes(req.method))return next();const token=req.get('x-csrf-token');if(!token||!req.session.csrfToken||Buffer.byteLength(token)!==Buffer.byteLength(req.session.csrfToken)||!crypto.timingSafeEqual(Buffer.from(token),Buffer.from(req.session.csrfToken)))return res.status(403).json({error:'درخواست معتبر نیست؛ صفحه را تازه‌سازی کنید.'});next()}
async function audit(req,action,type,id,details={}){const severity=/failed|denied|blocked|error/i.test(action)?'warning':/deleted|removed|password_reset|archived/i.test(action)?'notice':'info';await query('INSERT INTO audit_logs(actor_id,action,entity_type,entity_id,details,ip_address,severity,user_agent,request_method,request_path) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[req.session.userId||null,action,type||null,id==null?null:String(id),JSON.stringify(details),req.ip,severity,String(req.get('user-agent')||'').slice(0,500),req.method,String(req.originalUrl||req.path||'').slice(0,500)]);}
module.exports={requireAuth,requireAdmin,requireOwner,requirePermission,csrf,audit};
