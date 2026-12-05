
const express=require('express'),crypto=require('crypto'),rateLimit=require('express-rate-limit'),bcrypt=require('bcryptjs');
const {pool,query}=require('../config/db');
const {requireAuth,requireAdmin,requireOwner,requirePermission,csrf,audit}=require('../middleware/security');
const router=express.Router();
const startedAt=Date.now();let apiRequestCount=0;

router.use((req,res,next)=>{apiRequestCount++;next()});
router.use(csrf);

const loginLimiter=rateLimit({windowMs:15*60*1000,limit:8,standardHeaders:true,legacyHeaders:false,message:{error:'تعداد تلاش‌های ورود بیش از حد مجاز است. ۱۵ دقیقه دیگر تلاش کنید.'}});
const registerLimiter=rateLimit({windowMs:60*60*1000,limit:5,standardHeaders:true,legacyHeaders:false,message:{error:'تعداد درخواست‌های ثبت‌نام بیش از حد مجاز است. یک ساعت دیگر تلاش کنید.'}});

const valid=(s,min=1,max=5000)=>typeof s==='string'&&s.trim().length>=min&&s.trim().length<=max;
const validPassword=s=>valid(s,8,72)&&Buffer.byteLength(s,'utf8')<=72;
const validEmail=s=>s==null||s===''||(typeof s==='string'&&s.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s));

router.get('/health',async(req,res)=>{
  try{
    await query('SELECT 1');
    res.json({ok:true,database:'connected'});
  }catch(e){
    res.status(503).json({ok:false,database:'unavailable'});
  }
});

router.get('/csrf',(req,res)=>{
  req.session.csrfToken ||= crypto.randomBytes(32).toString('hex');
  res.json({csrfToken:req.session.csrfToken});
});

router.get('/announcements',async(req,res,next)=>{
  try{
    const r=await query("SELECT id,title,body,published_at FROM announcements WHERE status='published' ORDER BY published_at DESC LIMIT 8");
    res.json({announcements:r.rows});
  }catch(e){next(e)}
});

router.post('/auth/register',registerLimiter,async(req,res,next)=>{
  try{
    const {username,password,display_name,email}=req.body;

    if(!valid(username,8,32)||!/^[a-zA-Z0-9_.-]+$/.test(username)||!valid(display_name,2,80)||!validPassword(password)||!validEmail(email)){
      return res.status(400).json({error:'نام کاربری و رمز عبور باید حداقل ۸ کاراکتر باشند و نام نمایشی معتبر وارد شود.'});
    }

    const hash=await bcrypt.hash(password,12);

    const r=await query(
      'INSERT INTO users(username,password_hash,display_name,email) VALUES($1,$2,$3,$4) RETURNING id,username,display_name,email,status,created_at',
      [username.trim().toLowerCase(),hash,display_name.trim(),valid(email,5,254)?email.trim().toLowerCase():null]
    );

    await new Promise((resolve,reject)=>req.session.regenerate(err=>err?reject(err):resolve()));

    req.session.userId=r.rows[0].id;
    req.session.csrfToken=crypto.randomBytes(32).toString('hex');

    await audit(req,'auth.registered','user',r.rows[0].id);

    res.status(201).json({
      user:{...r.rows[0],isAdmin:false,role:'player'},
      csrfToken:req.session.csrfToken
    });
  }catch(e){
    if(e.code==='23505')return res.status(409).json({error:'این نام کاربری یا ایمیل قبلاً ثبت شده است.'});
    next(e);
  }
});

router.post('/auth/login',loginLimiter,async(req,res,next)=>{
  try{
    const {username,password}=req.body;

    if(!valid(username,2,32)||!valid(password,1,200)){
      return res.status(400).json({error:'نام کاربری و رمز عبور را وارد کنید.'});
    }

    const r=await query(
      'SELECT id,username,password_hash,display_name,status,failed_login_count,locked_until FROM users WHERE lower(username)=lower($1) ORDER BY id LIMIT 1',
      [username.trim().toLowerCase()]
    );

    if(!r.rowCount)return res.status(401).json({error:'نام کاربری یا رمز عبور نادرست است.'});

    const u=r.rows[0];

    if(u.locked_until&&new Date(u.locked_until)>new Date()){
      return res.status(423).json({error:'حساب موقتاً قفل شده است. کمی بعد تلاش کنید.'});
    }

    if(u.status!=='active'){
      return res.status(403).json({error:'وضعیت حساب شما اجازه ورود نمی‌دهد.'});
    }

    if(!await bcrypt.compare(password,u.password_hash)){
      const count=u.failed_login_count+1;

      await query(
        "UPDATE users SET failed_login_count=$1,locked_until=CASE WHEN $1>=8 THEN now()+interval '15 minutes' ELSE NULL END WHERE id=$2",
        [count,u.id]
      );

      await audit(req,'auth.login_failed','user',u.id);

      return res.status(401).json({error:'نام کاربری یا رمز عبور نادرست است.'});
    }

    await query(
      'UPDATE users SET failed_login_count=0,locked_until=NULL,last_login_at=now() WHERE id=$1',
      [u.id]
    );

    await new Promise((resolve,reject)=>req.session.regenerate(err=>err?reject(err):resolve()));

    req.session.userId=u.id;
    req.session.csrfToken=crypto.randomBytes(32).toString('hex');

    const a=await query(
      'SELECT role,rank_title FROM admins WHERE user_id=$1 AND is_active=true',
      [u.id]
    );

    await audit(req,'auth.login','user',u.id);

    res.json({
      user:{
        id:u.id,
        username:u.username,
        display_name:u.display_name,
        isAdmin:!!a.rowCount,
        role:a.rows[0]?.role||'player',
        rank_title:a.rows[0]?.rank_title||null
      },
      csrfToken:req.session.csrfToken
    });
  }catch(e){next(e)}
});

router.post('/auth/logout',requireAuth,async(req,res,next)=>{
  try{
    await audit(req,'auth.logout','user',req.session.userId);

    req.session.destroy(err=>{
      if(err)return res.status(500).json({error:'خروج انجام نشد.'});
      res.clearCookie('sc.sid');
      res.json({ok:true});
    });
  }catch(e){next(e)}
});

router.get('/auth/me',requireAuth,async(req,res,next)=>{
  try{
    const r=await query(
      'SELECT id,username,display_name,email,status,player_id,created_at,last_login_at FROM users WHERE id=$1',
      [req.session.userId]
    );

    const a=await query(
      'SELECT role,rank_title FROM admins WHERE user_id=$1 AND is_active=true',
      [req.session.userId]
    );

    const perms=a.rowCount&&a.rows[0].role!=='owner'
      ?(await query(
        'SELECT p.code FROM admin_permissions ap JOIN permissions p ON p.id=ap.permission_id WHERE ap.admin_user_id=$1',
        [req.session.userId]
      )).rows.map(x=>x.code)
      :[];

    res.json({
      user:{
        ...r.rows[0],
        isAdmin:!!a.rowCount,
        role:a.rows[0]?.role||'player',
        rank_title:a.rows[0]?.rank_title||null,
        permissions:perms
      }
    });
  }catch(e){next(e)}
});

router.post('/auth/change-password',requireAuth,async(req,res,next)=>{
  try{
    const {current_password,new_password}=req.body;

    if(!valid(current_password,1,200)||!validPassword(new_password)){
      return res.status(400).json({error:'رمز فعلی و رمز جدید حداقل ۸ کاراکتری را وارد کنید.'});
    }

    const r=await query(
      'SELECT password_hash FROM users WHERE id=$1',
      [req.session.userId]
    );

    if(!r.rowCount||!await bcrypt.compare(current_password,r.rows[0].password_hash)){
      return res.status(400).json({error:'رمز فعلی صحیح نیست.'});
    }

    const hash=await bcrypt.hash(new_password,12);

    await query(
      'UPDATE users SET password_hash=$1 WHERE id=$2',
      [hash,req.session.userId]
    );

    await audit(req,'auth.password_changed','user',req.session.userId);

    res.json({ok:true});
  }catch(e){next(e)}
});

router.patch('/auth/profile',requireAuth,async(req,res,next)=>{
  try{
    const {display_name,email}=req.body;

    if(!valid(display_name,2,80)||!validEmail(email)){
      return res.status(400).json({error:'نام نمایشی یا ایمیل معتبر نیست.'});
    }

    const r=await query(
      'UPDATE users SET display_name=$1,email=$2,updated_at=now() WHERE id=$3 RETURNING id,username,display_name,email,status,player_id,created_at,last_login_at',
      [display_name.trim(),email||null,req.session.userId]
    );

    await audit(req,'profile.updated','user',req.session.userId);

    res.json({user:r.rows[0]});
  }catch(e){next(e)}
});

/* PLAYER */

router.get('/player/overview',requireAuth,async(req,res,next)=>{
  try{
    const [t,m,a,u]=await Promise.all([
      query("SELECT count(*)::int total,count(*) FILTER(WHERE status<>'closed')::int open FROM tickets WHERE user_id=$1",[req.session.userId]),
      query('SELECT count(*)::int total FROM ticket_messages m JOIN tickets t ON t.id=m.ticket_id WHERE t.user_id=$1',[req.session.userId]),
      query("SELECT id,title,body,published_at FROM announcements WHERE status='published' ORDER BY published_at DESC LIMIT 5"),
      query('SELECT id,username,display_name,email,player_id,created_at,last_login_at FROM users WHERE id=$1',[req.session.userId])
    ]);

    res.json({player:u.rows[0]||null,tickets:t.rows[0],messages:m.rows[0],announcements:a.rows});
  }catch(e){next(e)}
});

router.get('/player/tickets',requireAuth,async(req,res,next)=>{
  try{
    const r=await query(
      'SELECT t.*, (SELECT count(*)::int FROM ticket_messages m WHERE m.ticket_id=t.id) message_count FROM tickets t WHERE user_id=$1 ORDER BY updated_at DESC',
      [req.session.userId]
    );

    res.json({tickets:r.rows});
  }catch(e){next(e)}
});

router.post('/player/tickets',requireAuth,async(req,res,next)=>{
  try{
    const {title,category,body}=req.body;

    if(!valid(title,4,140)||!valid(body,5,5000)){
      return res.status(400).json({error:'عنوان و توضیحات معتبر وارد کنید.'});
    }

    const c=await pool.connect();

    try{
      await c.query('BEGIN');

      const ticket=await c.query(
        "INSERT INTO tickets(public_id,user_id,title,category) VALUES('SC-'||upper(substr(encode(gen_random_bytes(5),'hex'),1,8)),$1,$2,$3) RETURNING *",
        [req.session.userId,title.trim(),valid(category,2,40)?category.trim():'عمومی']
      );

      await c.query(
        'INSERT INTO ticket_messages(ticket_id,sender_id,sender_name,body) SELECT $1,$2,display_name,$3 FROM users WHERE id=$2',
        [ticket.rows[0].id,req.session.userId,body.trim()]
      );

      await c.query('COMMIT');

      await audit(req,'ticket.created','ticket',ticket.rows[0].id);

      res.status(201).json({ticket:ticket.rows[0]});
    }catch(e){
      await c.query('ROLLBACK');
      throw e;
    }finally{
      c.release();
    }
  }catch(e){next(e)}
});

router.get('/player/tickets/:id',requireAuth,async(req,res,next)=>{
  try{
    const t=await query(
      'SELECT * FROM tickets WHERE public_id=$1 AND user_id=$2',
      [req.params.id,req.session.userId]
    );

    if(!t.rowCount)return res.status(404).json({error:'تیکت پیدا نشد.'});

    const m=await query(
      "SELECT m.id,m.body,m.created_at,COALESCE(u.display_name,m.sender_name,'کاربر حذف‌شده') AS display_name,m.sender_id=$2 AS mine FROM ticket_messages m LEFT JOIN users u ON u.id=m.sender_id WHERE m.ticket_id=$1 ORDER BY m.created_at",
      [t.rows[0].id,req.session.userId]
    );

    res.json({ticket:t.rows[0],messages:m.rows});
  }catch(e){next(e)}
});

router.post('/player/tickets/:id/messages',requireAuth,async(req,res,next)=>{
  try{
    if(!valid(req.body.body,1,5000)){
      return res.status(400).json({error:'متن پیام را وارد کنید.'});
    }

    const t=await query(
      "SELECT id FROM tickets WHERE public_id=$1 AND user_id=$2 AND status<>'closed'",
      [req.params.id,req.session.userId]
    );

    if(!t.rowCount){
      return res.status(404).json({error:'تیکت بسته است یا وجود ندارد.'});
    }

    await query(
      'INSERT INTO ticket_messages(ticket_id,sender_id,sender_name,body) SELECT $1,$2,display_name,$3 FROM users WHERE id=$2',
      [t.rows[0].id,req.session.userId,req.body.body.trim()]
    );

    await query(
      "UPDATE tickets SET status='open',updated_at=now() WHERE id=$1",
      [t.rows[0].id]
    );

    await audit(req,'ticket.message_added','ticket',t.rows[0].id);

    res.status(201).json({ok:true});
  }catch(e){next(e)}
});

/* ADMIN DASHBOARD */

router.get('/admin/stats',requireAuth,requireAdmin,requirePermission('dashboard.view'),async(req,res,next)=>{
  try{
    const r=await query(
      "SELECT (SELECT count(*)::int FROM users u WHERE NOT EXISTS(SELECT 1 FROM admins a WHERE a.user_id=u.id)) players,(SELECT count(*)::int FROM users u WHERE u.status='active' AND NOT EXISTS(SELECT 1 FROM admins a WHERE a.user_id=u.id)) active_players,(SELECT count(*)::int FROM users u WHERE u.status IN ('blocked','suspended') AND NOT EXISTS(SELECT 1 FROM admins a WHERE a.user_id=u.id)) blocked_players,(SELECT count(*)::int FROM admins a JOIN users u ON u.id=a.user_id WHERE a.is_active AND u.status='active') admins,(SELECT count(*)::int FROM tickets WHERE status<>'closed') open_tickets,(SELECT count(*)::int FROM tickets WHERE status='closed') closed_tickets,(SELECT count(*)::int FROM announcements) announcements"
    );

    const recent=await query(
      'SELECT l.*,u.username FROM audit_logs l LEFT JOIN users u ON u.id=l.actor_id ORDER BY l.created_at DESC LIMIT 12'
    );

    const activity=await query(
      "SELECT to_char(g.day,'YYYY-MM-DD') AS day,count(l.id)::int AS count FROM generate_series(current_date-interval '6 days',current_date,interval '1 day') AS g(day) LEFT JOIN audit_logs l ON l.created_at>=g.day AND l.created_at<g.day+interval '1 day' GROUP BY g.day ORDER BY g.day"
    );

    res.json({stats:r.rows[0],recent:recent.rows,activity:activity.rows});
  }catch(e){next(e)}
});

router.get('/admin/players',requireAuth,requireAdmin,requirePermission('players.view'),async(req,res,next)=>{
  try{
    const s=`%${String(req.query.q||'').slice(0,60)}%`;

    const r=await query(
      'SELECT id,username,display_name,email,status,player_id,created_at,last_login_at FROM users WHERE NOT EXISTS(SELECT 1 FROM admins a WHERE a.user_id=users.id) AND (username ILIKE $1 OR display_name ILIKE $1) ORDER BY created_at DESC LIMIT 200',
      [s]
    );

    res.json({players:r.rows});
  }catch(e){next(e)}
});

router.post('/admin/players',requireAuth,requireAdmin,requirePermission('players.manage'),async(req,res,next)=>{
  try{
    const {username,password,display_name,email,player_id}=req.body;

    if(!valid(username,8,32)||!/^[a-zA-Z0-9_.-]+$/.test(username)||!validPassword(password)||!valid(display_name,2,80)||!validEmail(email)||(player_id!=null&&String(player_id).length>64)){
      return res.status(400).json({error:'نام کاربری، رمز، نام نمایشی یا شناسه بازیکن معتبر نیست.'});
    }

    const hash=await bcrypt.hash(password,12);

    const r=await query(
      'INSERT INTO users(username,password_hash,display_name,email,player_id) VALUES($1,$2,$3,$4,$5) RETURNING id,username,display_name,email,player_id,status,created_at',
      [username.trim().toLowerCase(),hash,display_name.trim(),email||null,player_id||null]
    );

    await audit(req,'player.created','user',r.rows[0].id);

    res.status(201).json({player:r.rows[0]});
  }catch(e){
    if(e.code==='23505')return res.status(409).json({error:'این نام کاربری قبلاً ثبت شده است.'});
    next(e);
  }
});

router.patch('/admin/players/:id',requireAuth,requireAdmin,requirePermission('players.manage'),async(req,res,next)=>{
  try{
    const {display_name,email,player_id,status}=req.body;

    if(!['active','suspended','blocked'].includes(status)||!valid(display_name,2,80)||!validEmail(email)||(player_id!=null&&String(player_id).length>64)){
      return res.status(400).json({error:'اطلاعات نامعتبر است.'});
    }

    const r=await query(
      "UPDATE users SET display_name=$1,email=$2,player_id=$3,status=$4,updated_at=now() WHERE id=$5 AND NOT EXISTS(SELECT 1 FROM admins WHERE user_id=users.id) RETURNING id,username,display_name,email,player_id,status",
      [display_name.trim(),email||null,player_id||null,status,req.params.id]
    );

    if(!r.rowCount){
      return res.status(404).json({error:'کاربر یافت نشد یا حساب مدیریتی قابل ویرایش از این بخش نیست.'});
    }

    await audit(req,'player.updated','user',req.params.id,{status});

    res.json({player:r.rows[0]});
  }catch(e){next(e)}
});

router.post('/admin/players/:id/reset-password',requireAuth,requireAdmin,requirePermission('players.manage'),async(req,res,next)=>{
  try{
    if(!validPassword(req.body.password)){
      return res.status(400).json({error:'رمز جدید باید حداقل ۸ کاراکتر باشد.'});
    }

    const hash=await bcrypt.hash(req.body.password,12);

    const r=await query(
      "UPDATE users SET password_hash=$1,failed_login_count=0,locked_until=NULL WHERE id=$2 AND NOT EXISTS(SELECT 1 FROM admins WHERE user_id=users.id) RETURNING id",
      [hash,req.params.id]
    );

    if(!r.rowCount){
      return res.status(404).json({error:'کاربر یافت نشد یا حساب مدیریتی قابل تغییر از این بخش نیست.'});
    }

    await query("DELETE FROM sessions WHERE sess->>'userId'=$1",[String(req.params.id)]);

    await audit(req,'player.password_reset','user',req.params.id);

    res.json({ok:true});
  }catch(e){next(e)}
});

router.delete('/admin/players/:id',requireAuth,requireAdmin,requirePermission('players.manage'),async(req,res,next)=>{
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    const target=await client.query(
      'SELECT id FROM users WHERE id=$1 AND NOT EXISTS(SELECT 1 FROM admins WHERE user_id=users.id) FOR UPDATE',
      [req.params.id]
    );
    if(!target.rowCount){
      await client.query('ROLLBACK');
      return res.status(404).json({error:'کاربر یافت نشد یا حذف حساب مدیر از این بخش مجاز نیست.'});
    }
    await client.query("DELETE FROM sessions WHERE sess->>'userId'=$1",[String(req.params.id)]);
    await client.query('DELETE FROM users WHERE id=$1',[req.params.id]);
    await client.query('COMMIT');
    await audit(req,'player.deleted','user',req.params.id);
    res.json({ok:true});
  }catch(e){
    await client.query('ROLLBACK').catch(()=>{});
    next(e);
  }finally{
    client.release();
  }
});


/* PUBLIC MANAGEMENT TEAM */
router.get('/team',async(req,res,next)=>{
  try{
    const r=await query('SELECT id,rank_title,display_name,sort_order FROM site_managers WHERE is_active=true ORDER BY sort_order,id');
    res.json({managers:r.rows});
  }catch(e){next(e)}
});

router.get('/admin/site-managers',requireAuth,requireAdmin,requireOwner,async(req,res,next)=>{
  try{res.json({managers:(await query('SELECT id,rank_title,display_name,sort_order,is_active FROM site_managers ORDER BY sort_order,id')).rows})}
  catch(e){next(e)}
});
router.post('/admin/site-managers',requireAuth,requireAdmin,requireOwner,async(req,res,next)=>{
  try{
    const {rank_title,display_name,sort_order}=req.body;
    const order=Number(sort_order)||0;
    if(!valid(rank_title,2,80)||!valid(display_name,2,80)||!Number.isInteger(order)||order<0||order>999)return res.status(400).json({error:'عنوان، نام و ترتیب نمایش معتبر وارد کنید.'});
    const r=await query('INSERT INTO site_managers(rank_title,display_name,sort_order) VALUES($1,$2,$3) RETURNING *',[rank_title.trim(),display_name.trim(),order]);
    await audit(req,'site_manager.created','site_manager',r.rows[0].id);
    res.status(201).json({manager:r.rows[0]});
  }catch(e){next(e)}
});
router.patch('/admin/site-managers/:id',requireAuth,requireAdmin,requireOwner,async(req,res,next)=>{
  try{
    const {rank_title,display_name,sort_order,is_active}=req.body;
    const order=sort_order===undefined?null:Number(sort_order);
    if((rank_title!==undefined&&!valid(rank_title,2,80))||(display_name!==undefined&&!valid(display_name,2,80))||(order!==null&&(!Number.isInteger(order)||order<0||order>999))||(is_active!==undefined&&typeof is_active!=='boolean'))return res.status(400).json({error:'اطلاعات عضو تیم معتبر نیست.'});
    const r=await query('UPDATE site_managers SET rank_title=COALESCE($1,rank_title),display_name=COALESCE($2,display_name),sort_order=COALESCE($3,sort_order),is_active=COALESCE($4,is_active),updated_at=now() WHERE id=$5 RETURNING *',[rank_title?.trim()||null,display_name?.trim()||null,order,is_active??null,req.params.id]);
    if(!r.rowCount)return res.status(404).json({error:'عضو تیم پیدا نشد.'});
    await audit(req,'site_manager.updated','site_manager',req.params.id);
    res.json({manager:r.rows[0]});
  }catch(e){next(e)}
});
router.delete('/admin/site-managers/:id',requireAuth,requireAdmin,requireOwner,async(req,res,next)=>{
  try{
    const r=await query('DELETE FROM site_managers WHERE id=$1 RETURNING id',[req.params.id]);
    if(!r.rowCount)return res.status(404).json({error:'عضو تیم پیدا نشد.'});
    await audit(req,'site_manager.deleted','site_manager',req.params.id);
    res.json({ok:true});
  }catch(e){next(e)}
});

/* ADMIN MANAGEMENT */

router.get('/admin/admins',requireAuth,requireAdmin,requireOwner,async(req,res,next)=>{
  try{
    const r=await query(
      "SELECT u.id,u.username,u.display_name,u.status,a.rank_title,a.role,a.is_active,COALESCE(array_agg(p.code) FILTER(WHERE p.code IS NOT NULL),ARRAY[]::varchar[]) permissions FROM admins a JOIN users u ON u.id=a.user_id LEFT JOIN admin_permissions ap ON ap.admin_user_id=a.user_id LEFT JOIN permissions p ON p.id=ap.permission_id GROUP BY u.id,a.user_id ORDER BY (a.role='owner') DESC,u.created_at"
    );

    res.json({
      admins:r.rows,
      permissions:(await query('SELECT code,description FROM permissions ORDER BY code')).rows
    });
  }catch(e){next(e)}
});

router.post('/admin/admins',requireAuth,requireAdmin,requireOwner,async(req,res,next)=>{
  try{
    const {username,password,display_name,rank_title,permissions}=req.body;

    if(!valid(username,8,32)||!/^[a-zA-Z0-9_.-]+$/.test(username)||!validPassword(password)||!valid(display_name,2,80)||!valid(rank_title,2,80)||!Array.isArray(permissions)){
      return res.status(400).json({error:'اطلاعات مدیر کامل نیست.'});
    }

    const hash=await bcrypt.hash(password,12),c=await pool.connect();

    try{
      await c.query('BEGIN');

      const u=await c.query(
        'INSERT INTO users(username,password_hash,display_name) VALUES($1,$2,$3) RETURNING id',
        [username.trim().toLowerCase(),hash,display_name.trim()]
      );

      await c.query(
        "INSERT INTO admins(user_id,rank_title,role) VALUES($1,$2,'admin')",
        [u.rows[0].id,rank_title.trim()]
      );

      for(const code of permissions){
        await c.query(
          'INSERT INTO admin_permissions(admin_user_id,permission_id) SELECT $1,id FROM permissions WHERE code=$2 ON CONFLICT DO NOTHING',
          [u.rows[0].id,code]
        );
      }

      await c.query('COMMIT');

      await audit(req,'admin.created','user',u.rows[0].id);

      res.status(201).json({ok:true});
    }catch(e){
      await c.query('ROLLBACK');

      if(e.code==='23505'){
        return res.status(409).json({error:'این نام کاربری قبلاً ثبت شده است.'});
      }

      throw e;
    }finally{
      c.release();
    }
  }catch(e){next(e)}
});

router.patch('/admin/admins/:id',requireAuth,requireAdmin,requireOwner,async(req,res,next)=>{
  try{
    const {rank_title,is_active,permissions,display_name}=req.body;
    const c=await pool.connect();

    try{
      await c.query('BEGIN');

      const a=await c.query(
        'SELECT role FROM admins WHERE user_id=$1 FOR UPDATE',
        [req.params.id]
      );

      if(!a.rowCount){
        await c.query('ROLLBACK');
        return res.status(404).json({error:'مدیر یافت نشد.'});
      }

      if(a.rows[0].role==='owner'){
        await c.query('ROLLBACK');
        return res.status(403).json({error:'تغییر حساب Owner از این بخش امکان‌پذیر نیست.'});
      }

      if(valid(display_name,2,80)){
        await c.query(
          'UPDATE users SET display_name=$1 WHERE id=$2',
          [display_name.trim(),req.params.id]
        );
      }

      if(valid(rank_title,2,80)||typeof is_active==='boolean'){
        await c.query(
          'UPDATE admins SET rank_title=COALESCE($1,rank_title),is_active=COALESCE($2,is_active) WHERE user_id=$3',
          [valid(rank_title,2,80)?rank_title.trim():null,typeof is_active==='boolean'?is_active:null,req.params.id]
        );
      }

      if(Array.isArray(permissions)){
        await c.query(
          'DELETE FROM admin_permissions WHERE admin_user_id=$1',
          [req.params.id]
        );

        for(const code of permissions){
          await c.query(
            'INSERT INTO admin_permissions(admin_user_id,permission_id) SELECT $1,id FROM permissions WHERE code=$2 ON CONFLICT DO NOTHING',
            [req.params.id,code]
          );
        }
      }

      await c.query('COMMIT');

      await audit(req,'admin.updated','user',req.params.id);

      res.json({ok:true});
    }catch(e){
      await c.query('ROLLBACK');
      throw e;
    }finally{
      c.release();
    }
  }catch(e){next(e)}
});

router.delete('/admin/admins/:id',requireAuth,requireAdmin,requireOwner,async(req,res,next)=>{
  try{
    if(String(req.params.id)===String(req.session.userId)){
      return res.status(400).json({error:'نمی‌توانید حساب خودتان را حذف کنید.'});
    }

    const r=await query(
      "DELETE FROM admins WHERE user_id=$1 AND role<>'owner' RETURNING user_id",
      [req.params.id]
    );

    if(!r.rowCount){
      return res.status(403).json({error:'حساب Owner قابل حذف نیست.'});
    }

    await audit(req,'admin.removed','user',req.params.id);

    res.json({ok:true});
  }catch(e){next(e)}
});

/* ANNOUNCEMENTS */

router.get('/admin/announcements',requireAuth,requireAdmin,requirePermission('announcements.manage'),async(req,res,next)=>{
  try{
    res.json({
      announcements:(await query('SELECT * FROM announcements ORDER BY created_at DESC')).rows
    });
  }catch(e){next(e)}
});

router.post('/admin/announcements',requireAuth,requireAdmin,requirePermission('announcements.manage'),async(req,res,next)=>{
  try{
    const {title,body,status}=req.body;

    if(!valid(title,3,120)||!valid(body,3,10000)||!['draft','published'].includes(status)){
      return res.status(400).json({error:'اطلاعات اطلاعیه معتبر نیست.'});
    }

    const r=await query(
      "INSERT INTO announcements(title,body,status,published_at,created_by) VALUES($1,$2,$3,CASE WHEN $3::varchar='published' THEN now() END,$4) RETURNING *",
      [title.trim(),body.trim(),status,req.session.userId]
    );

    await audit(req,'announcement.created','announcement',r.rows[0].id,{status}).catch(error=>console.error('Announcement audit failed:',error));

    res.status(201).json({announcement:r.rows[0]});
  }catch(e){next(e)}
});

router.patch('/admin/announcements/:id',requireAuth,requireAdmin,requirePermission('announcements.manage'),async(req,res,next)=>{
  try{
    const {title,body,status}=req.body;

    if(!valid(title,3,120)||!valid(body,3,10000)||!['draft','published'].includes(status)){
      return res.status(400).json({error:'اطلاعات نامعتبر است.'});
    }

    const r=await query(
      "UPDATE announcements SET title=$1,body=$2,status=$3,published_at=CASE WHEN $3::varchar='published' THEN COALESCE(published_at,now()) ELSE NULL END,updated_at=now() WHERE id=$4 RETURNING *",
      [title.trim(),body.trim(),status,req.params.id]
    );

    if(!r.rowCount)return res.status(404).json({error:'اطلاعیه پیدا نشد.'});

    await audit(req,'announcement.updated','announcement',req.params.id).catch(error=>console.error('Announcement audit failed:',error));

    res.json({announcement:r.rows[0]});
  }catch(e){next(e)}
});

router.delete('/admin/announcements/:id',requireAuth,requireAdmin,requirePermission('announcements.manage'),async(req,res,next)=>{
  try{
    const r=await query('DELETE FROM announcements WHERE id=$1 RETURNING id',[req.params.id]);
    if(!r.rowCount)return res.status(404).json({error:'اطلاعیه پیدا نشد.'});
    await audit(req,'announcement.deleted','announcement',req.params.id).catch(error=>console.error('Announcement audit failed:',error));
    res.json({ok:true});
  }catch(e){next(e)}
});

/* TICKETS */

router.get('/admin/assignees',requireAuth,requireAdmin,requirePermission('tickets.manage'),async(req,res,next)=>{
  try{
    res.json({
      admins:(await query(
        "SELECT u.id,u.display_name,a.rank_title FROM admins a JOIN users u ON u.id=a.user_id WHERE a.is_active=true AND u.status='active' ORDER BY u.display_name"
      )).rows
    });
  }catch(e){next(e)}
});

router.get('/admin/tickets',requireAuth,requireAdmin,requirePermission('tickets.view_all'),async(req,res,next)=>{
  try{
    const rawStatus=String(req.query.status||'');
    const status=['open','in_progress','answered','closed'].includes(rawStatus)?rawStatus:'';
    const q=`%${String(req.query.q||'').slice(0,60)}%`;

    const r=await query(
      "SELECT t.*,u.username,u.display_name,(SELECT count(*)::int FROM ticket_messages m WHERE m.ticket_id=t.id) message_count FROM tickets t JOIN users u ON u.id=t.user_id WHERE ($1='' OR t.status=$1) AND (t.public_id ILIKE $2 OR t.title ILIKE $2 OR u.username ILIKE $2) ORDER BY CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 ELSE 2 END,t.updated_at DESC LIMIT 250",
      [status,q]
    );

    res.json({tickets:r.rows});
  }catch(e){next(e)}
});

router.get('/admin/tickets/:id',requireAuth,requireAdmin,requirePermission('tickets.view_all'),async(req,res,next)=>{
  try{
    const t=await query(
      'SELECT t.*,u.username,u.display_name FROM tickets t JOIN users u ON u.id=t.user_id WHERE t.public_id=$1',
      [req.params.id]
    );

    if(!t.rowCount)return res.status(404).json({error:'تیکت پیدا نشد.'});

    const m=await query(
      "SELECT m.*,COALESCE(u.display_name,m.sender_name,'کاربر حذف‌شده') AS display_name,m.sender_id=$2 AS mine FROM ticket_messages m LEFT JOIN users u ON u.id=m.sender_id WHERE m.ticket_id=$1 ORDER BY m.created_at",
      [t.rows[0].id,req.session.userId]
    );

    res.json({ticket:t.rows[0],messages:m.rows});
  }catch(e){next(e)}
});

router.post('/admin/tickets/:id/messages',requireAuth,requireAdmin,requirePermission('tickets.reply'),async(req,res,next)=>{
  try{
    if(!valid(req.body.body,1,5000)){
      return res.status(400).json({error:'متن پاسخ را وارد کنید.'});
    }

    const t=await query(
      "SELECT id FROM tickets WHERE public_id=$1 AND status<>'closed'",
      [req.params.id]
    );

    if(!t.rowCount){
      return res.status(404).json({error:'تیکت بسته یا ناموجود است.'});
    }

    await query(
      'INSERT INTO ticket_messages(ticket_id,sender_id,sender_name,body) SELECT $1,$2,display_name,$3 FROM users WHERE id=$2',
      [t.rows[0].id,req.session.userId,req.body.body.trim()]
    );

    await query(
      "UPDATE tickets SET status='answered',updated_at=now() WHERE id=$1",
      [t.rows[0].id]
    );

    await audit(req,'ticket.replied','ticket',t.rows[0].id);

    res.status(201).json({ok:true});
  }catch(e){next(e)}
});

router.patch('/admin/tickets/:id',requireAuth,requireAdmin,requirePermission('tickets.manage'),async(req,res,next)=>{
  try{
    const {status,priority,assigned_admin_id}=req.body;

    if(!['open','in_progress','answered','closed'].includes(status)||!['low','normal','high','urgent'].includes(priority)){
      return res.status(400).json({error:'وضعیت یا اولویت نامعتبر است.'});
    }

    if(assigned_admin_id){
      const assignee=await query(
        "SELECT 1 FROM admins WHERE user_id=$1 AND is_active=true",
        [assigned_admin_id]
      );

      if(!assignee.rowCount){
        return res.status(400).json({error:'مدیر انتخاب‌شده معتبر یا فعال نیست.'});
      }
    }

    const r=await query(
      'UPDATE tickets SET status=$1,priority=$2,assigned_admin_id=$3,updated_at=now() WHERE public_id=$4 RETURNING id',
      [status,priority,assigned_admin_id||null,req.params.id]
    );

    if(!r.rowCount)return res.status(404).json({error:'تیکت پیدا نشد.'});

    await audit(req,'ticket.updated','ticket',r.rows[0].id,{status,priority});

    res.json({ok:true});
  }catch(e){next(e)}
});

/* DELETE TICKET + ALL MESSAGES */

router.delete('/admin/tickets/:id',requireAuth,requireAdmin,requirePermission('tickets.manage'),async(req,res,next)=>{
  const client=await pool.connect();

  try{
    await client.query('BEGIN');

    const ticket=await client.query(
      'SELECT id,public_id FROM tickets WHERE public_id=$1 FOR UPDATE',
      [req.params.id]
    );

    if(!ticket.rowCount){
      await client.query('ROLLBACK');
      return res.status(404).json({error:'تیکت پیدا نشد.'});
    }

    const ticketId=ticket.rows[0].id;
    const publicId=ticket.rows[0].public_id;

    await client.query(
      'DELETE FROM ticket_messages WHERE ticket_id=$1',
      [ticketId]
    );

    await client.query(
      'DELETE FROM tickets WHERE id=$1',
      [ticketId]
    );

    await client.query('COMMIT');

    try{
      await audit(req,'ticket.deleted','ticket',ticketId,{public_id:publicId});
    }catch(auditError){
      console.error('Ticket deletion audit failed:',auditError);
    }

    return res.json({
      ok:true,
      message:'تیکت و تمام پیام‌های آن حذف شدند.'
    });

  }catch(e){
    await client.query('ROLLBACK').catch(()=>{});
    next(e);
  }finally{
    client.release();
  }
});

/* AUDIT - بدون بایگانی، جست‌وجو و فیلتر */
router.get('/admin/audit',requireAuth,requireAdmin,requirePermission('audit.view'),async(req,res,next)=>{
  try{
    const limit=500;
    const count=await query('SELECT count(*)::int AS total FROM audit_logs');
    const logs=await query('SELECT l.id,l.actor_id,l.action,l.entity_type,l.entity_id,l.details,l.ip_address,l.created_at,l.severity,l.user_agent,l.request_method,l.request_path,u.username FROM audit_logs l LEFT JOIN users u ON u.id=l.actor_id ORDER BY l.created_at DESC,l.id DESC LIMIT $1',[limit]);
    const summary=await query("SELECT count(*)::int AS total,count(*) FILTER(WHERE created_at>=now()-interval '24 hours')::int AS last_24h,count(*) FILTER(WHERE action LIKE 'auth.login_failed%')::int AS failed_logins FROM audit_logs");
    res.json({logs:logs.rows,limit,total:count.rows[0].total,summary:summary.rows[0]});
  }catch(e){next(e)}
});

// حذف دائمی همه گزارش‌ها؛ فقط Owner مجاز است. یک رکورد جدید برای ثبت خودِ پاک‌سازی باقی می‌ماند.
router.delete('/admin/audit/all',requireAuth,requireAdmin,requireOwner,async(req,res,next)=>{
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    const result=await client.query('DELETE FROM audit_logs');
    await client.query('COMMIT');
    await audit(req,'audit.bulk_deleted','audit_log',null,{deleted_count:result.rowCount,retained_cleanup_event:true});
    res.json({ok:true,deleted:result.rowCount,message:`${result.rowCount} گزارش برای همیشه حذف شد. گزارش این عملیات به‌عنوان سابقه امنیتی باقی ماند.`});
  }catch(e){
    await client.query('ROLLBACK').catch(()=>{});
    next(e);
  }finally{client.release()}
});

// جزئیات بازیکن؛ فقط فیلدهای غیرمحرمانه برگردانده می‌شوند.
router.get('/admin/players/:id',requireAuth,requireAdmin,requirePermission('players.view'),async(req,res,next)=>{
  try{
    const r=await query(
      "SELECT id,username,display_name,email,status,player_id,created_at,last_login_at FROM users WHERE id=$1 AND NOT EXISTS(SELECT 1 FROM admins WHERE user_id=users.id)",
      [req.params.id]
    );

    if(!r.rowCount)return res.status(404).json({error:'بازیکن پیدا نشد.'});

    const tickets=await query(
      'SELECT public_id,title,status,priority,created_at,updated_at FROM tickets WHERE user_id=$1 ORDER BY updated_at DESC LIMIT 30',
      [req.params.id]
    );

    const logs=await query(
      "SELECT action,created_at,details FROM audit_logs WHERE entity_type='user' AND entity_id=$1 ORDER BY created_at DESC LIMIT 20",
      [String(req.params.id)]
    );

    res.json({player:r.rows[0],tickets:tickets.rows,activity:logs.rows});
  }catch(e){next(e)}
});

// وضعیت سرویس‌ها؛ فقط داده‌های غیرحساس سیستم.
router.get('/admin/monitor',requireAuth,requireAdmin,requirePermission('settings.manage'),async(req,res,next)=>{
  try{
    let database='connected';

    try{
      await query('SELECT 1');
    }catch(e){
      database='unavailable';
    }

    let errors=[];

    try{
      errors=(await query(
        'SELECT message,created_at FROM system_errors ORDER BY created_at DESC LIMIT 20'
      )).rows;
    }catch(e){}

    res.json({
      application:'online',
      database,
      uptime_seconds:Math.floor((Date.now()-startedAt)/1000),
      node:process.version,
      memory:process.memoryUsage(),
      api_requests:apiRequestCount,
      errors
    });
  }catch(e){next(e)}
});

/* DATABASE */

const DB_TABLES={
  users:['id','username','display_name','email','status','player_id','created_at','updated_at','last_login_at'],
  admins:['user_id','rank_title','role','is_active','created_at'],
  permissions:['id','code','description'],
  admin_permissions:['admin_user_id','permission_id'],
  announcements:['id','title','body','status','published_at','created_by','created_at','updated_at'],
  tickets:['id','public_id','user_id','assigned_admin_id','title','category','priority','status','created_at','updated_at'],
  ticket_messages:['id','ticket_id','sender_id','sender_name','body','created_at'],
  audit_logs:['id','actor_id','action','entity_type','entity_id','details','ip_address','created_at'],
  sessions:[]
};

router.get('/admin/database/tables',requireAuth,requireAdmin,requireOwner,async(req,res,next)=>{
  try{
    const names=Object.keys(DB_TABLES);
    const counts={};

    for(const name of names){
      const r=await query(`SELECT count(*)::int AS count FROM "${name}"`);
      counts[name]=r.rows[0].count;
    }

    res.json({
      tables:names.map(name=>({
        name,
        count:counts[name],
        protected:name==='sessions'||name==='users'
      }))
    });
  }catch(e){next(e)}
});

router.get('/admin/database/tables/:table/columns',requireAuth,requireAdmin,requireOwner,async(req,res,next)=>{
  try{
    const table=req.params.table;

    if(!Object.hasOwn(DB_TABLES,table)){
      return res.status(404).json({error:'جدول مجاز پیدا نشد.'});
    }

    const r=await query(
      'SELECT column_name,data_type,is_nullable FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=$1 ORDER BY ordinal_position',
      [table]
    );

    const hidden=table==='users'
      ?['password_hash','failed_login_count','locked_until']
      :table==='sessions'
        ?['sess','sid']
        :[];

    res.json({columns:r.rows.filter(c=>!hidden.includes(c.column_name))});
  }catch(e){next(e)}
});

router.get('/admin/database/tables/:table/rows',requireAuth,requireAdmin,requireOwner,async(req,res,next)=>{
  try{
    const table=req.params.table;

    if(!Object.hasOwn(DB_TABLES,table)){
      return res.status(404).json({error:'جدول مجاز پیدا نشد.'});
    }

    if(table==='sessions'){
      return res.status(403).json({error:'برای امنیت، محتوای نشست‌ها قابل مشاهده نیست.'});
    }

    const allowed=DB_TABLES[table];
    const limit=Math.min(Math.max(Number(req.query.limit)||25,1),100);
    const offset=Math.max(Number(req.query.offset)||0,0);
    const q=String(req.query.q||'').slice(0,80);

    const cols=allowed.map(c=>`"${c}"`).join(',');
    let where='';
    const params=[];

    if(q){
      const searchable=allowed.filter(c=>![
        'id','user_id','assigned_admin_id','admin_user_id',
        'permission_id','created_by','actor_id','sender_id','ticket_id'
      ].includes(c));

      if(searchable.length){
        where=' WHERE concat_ws(\' \','+
          searchable.map(c=>`"${c}"::text`).join(',')+
          ') ILIKE $1';

        params.push(`%${q}%`);
      }
    }

    const count=await query(
      `SELECT count(*)::int AS count FROM "${table}"${where}`,
      params
    );

    params.push(limit,offset);

    const rows=await query(
      `SELECT ${cols} FROM "${table}"${where} ORDER BY 1 DESC LIMIT $${params.length-1} OFFSET $${params.length}`,
      params
    );

    res.json({
      rows:rows.rows,
      total:count.rows[0].count,
      limit,
      offset
    });
  }catch(e){next(e)}
});

/* 404 */

router.use((req,res)=>{
  res.status(404).json({error:'مسیر درخواستی پیدا نشد.'});
});

module.exports=router;
