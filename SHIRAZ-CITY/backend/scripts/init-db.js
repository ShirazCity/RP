require('dotenv').config();
const fs=require('fs');const path=require('path');const {pool}=require('../config/db');
(async()=>{try{await pool.query(fs.readFileSync(path.join(__dirname,'../../database/schema.sql'),'utf8'));console.log('ساختار پایگاه داده آماده شد.')}catch(e){console.error(e.message);process.exitCode=1}finally{await pool.end()}})();
