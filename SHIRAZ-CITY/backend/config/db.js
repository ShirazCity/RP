const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : undefined, max: 15, idleTimeoutMillis: 30000 });
pool.on('error', err => console.error('خطای اتصال PostgreSQL:', err.message));
module.exports = { pool, query: (text, params) => pool.query(text, params) };
