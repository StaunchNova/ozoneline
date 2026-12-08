const { Pool } = require('pg');
const env = require('../config/env');

let pool;

function getPool() {
  if (!env.databaseUrl) {
    const error = new Error('PostgreSQL is not configured. Set DATABASE_URL on the server.');
    error.code = 'DATABASE_NOT_CONFIGURED';
    error.status = 503;
    throw error;
  }
  if (!pool) {
    pool = new Pool({ connectionString: env.databaseUrl, max: 5, idleTimeoutMillis: 30_000 });
    pool.on('error', () => console.error('Unexpected idle PostgreSQL client error.'));
  }
  return pool;
}

module.exports = { getPool };
