const path = require('node:path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const defaultFrontendOrigins = [
  'https://ozonelineholdings.com',
  'https://www.ozonelineholdings.com',
  'http://localhost:5500',
  'http://127.0.0.1:5500',
];

const frontendOrigins = (process.env.FRONTEND_ORIGINS || defaultFrontendOrigins.join(','))
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

module.exports = Object.freeze({
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number.parseInt(process.env.PORT || '3000', 10),
  frontendOrigins,
  ratehawk: Object.freeze({
    baseUrl: process.env.RATEHAWK_BASE_URL || 'https://api-sandbox.ratehawk.com',
    keyId: process.env.RATEHAWK_KEY_ID || '',
    apiKey: process.env.RATEHAWK_API_KEY || process.env.RATEHAWK_ACCESS_TOKEN || '',
    timeoutMs: Number.parseInt(process.env.RATEHAWK_TIMEOUT_MS || '10000', 10),
  }),
  databaseUrl: process.env.DATABASE_URL || '',
  adminApiToken: process.env.ADMIN_API_TOKEN || '',
});
