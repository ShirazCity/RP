require('dotenv').config();
const path=require('path'),crypto=require('crypto'),express=require('express'),session=require('express-session'),PgStore=require('connect-pg-simple')(session),helmet=require('helmet');
const {pool,query}=require('./config/db');
const app=express(),PORT=Number(process.env.PORT)||3000,ROOT=path.join(__dirname,'../frontend');
app.disable('x-powered-by');app.set('trust proxy',process.env.TRUST_PROXY==='true'?1:(Number(process.env.TRUST_PROXY)||0));
if(process.env.NODE_ENV==='production'&&(!process.env.SESSION_SECRET||process.env.SESSION_SECRET.length<32||!process.env.DATABASE_URL)){throw new Error('در محیط عملیاتی DATABASE_URL و SESSION_SECRET حداقل ۳۲ نویسه‌ای الزامی است.')}
app.use(helmet({contentSecurityPolicy:{directives:{defaultSrc:["'self'"],scriptSrc:["'self'","'unsafe-inline'"],styleSrc:["'self'","'unsafe-inline'",'https://fonts.googleapis.com'],fontSrc:["'self'",'https://fonts.gstatic.com','data:'],imgSrc:["'self'",'data:','blob:'],connectSrc:["'self'"],objectSrc:["'none'"],baseUri:["'self'"],frameAncestors:["'none'"]}},crossOriginEmbedderPolicy:false}));
app.use(express.json({limit:'30kb',strict:true}));app.use(express.urlencoded({extended:false,limit:'10kb'}));
app.use((req,res,next)=>{if(!req.body||typeof req.body!=='object')req.body={};next()});
const sessionSecret=process.env.SESSION_SECRET||(process.env.NODE_ENV==='production'?null:crypto.randomBytes(48).toString('hex'));
app.use(session({store:new PgStore({pool,tableName:'sessions',createTableIfMissing:false}),secret:sessionSecret,resave:false,saveUninitialized:false,name:'sc.sid',cookie:{httpOnly:true,sameSite:'lax',secure:process.env.NODE_ENV==='production'||process.env.SESSION_SECURE==='true',maxAge:1000*60*60*8}}));
app.use('/api',require('./routes/api'));
app.use(express.static(ROOT,{extensions:['html']}));
app.get('*',(req,res)=>res.sendFile(path.join(ROOT,'index.html')));
app.use((err,req,res,next)=>{console.error(err);if(res.headersSent)return next(err);if(req.path.startsWith('/api')){query('INSERT INTO system_errors(message,created_at) VALUES($1,now())',[String(err.message||'Internal error').slice(0,500)]).catch(()=>{});return res.status(500).json({error:'خطای داخلی سرور رخ داد.'})}res.status(500).send('خطای داخلی سرور رخ داد.');});
app.listen(PORT,()=>console.log(`SHIRAZ CITY روی http://localhost:${PORT} اجرا شد`));
