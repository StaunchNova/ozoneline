const crypto = require('node:crypto');
const env = require('../config/env');

function requireAdmin(req, res, next) {
  const configured = env.adminApiToken;
  const supplied = req.get('authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(supplied);
  if (!configured || !match) {
    return res.status(401).json({ status: 'error', error: { code: 'ADMIN_AUTH_REQUIRED', message: 'A configured admin bearer token is required.' } });
  }
  const expected = Buffer.from(configured);
  const actual = Buffer.from(match[1]);
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    return res.status(401).json({ status: 'error', error: { code: 'ADMIN_AUTH_FAILED', message: 'Admin authentication failed.' } });
  }
  return next();
}

module.exports = requireAdmin;
