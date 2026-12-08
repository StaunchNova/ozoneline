const fs = require('node:fs/promises');
const path = require('node:path');
const { getPool } = require('./pool');

async function migrate() {
  const pool = getPool();
  const sql = await fs.readFile(path.join(__dirname, 'migrations', '001_hotel_static_data.sql'), 'utf8');
  await pool.query(sql);
  console.log('Hotel static-data schema is ready.');
  await pool.end();
}

migrate().catch((error) => {
  console.error(error.code === 'DATABASE_NOT_CONFIGURED' ? error.message : 'Database migration failed. Check PostgreSQL connection and migration permissions.');
  process.exitCode = 1;
});
