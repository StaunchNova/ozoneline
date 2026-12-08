const env = require('./env');

module.exports = Object.freeze({
  baseUrl: env.ratehawk.baseUrl,
  keyId: env.ratehawk.keyId,
  apiKey: env.ratehawk.apiKey,
  timeoutMs: env.ratehawk.timeoutMs,
});
