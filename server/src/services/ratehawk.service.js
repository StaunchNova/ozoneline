const config = require('../config/ratehawk');

const OVERVIEW_PATH = '/api/b2b/v3/overview/';
const SANDBOX_HOST = 'api-sandbox.ratehawk.com';

class RateHawkServiceError extends Error {
  constructor(code, message, httpStatus) {
    super(message);
    this.name = 'RateHawkServiceError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

function isPlaceholder(value) {
  return !value || /^(your_|replace_|placeholder|change.?me)/i.test(value.trim());
}

function hasCredentials() {
  return !isPlaceholder(config.keyId) && !isPlaceholder(config.apiKey);
}

function assertConfiguration() {
  if (!hasCredentials()) {
    throw new RateHawkServiceError(
      'RATEHAWK_NOT_CONFIGURED',
      'RateHawk sandbox credentials are missing or still set to placeholders.',
      503,
    );
  }

  let base;
  try {
    base = new URL(config.baseUrl);
  } catch {
    throw new RateHawkServiceError(
      'RATEHAWK_CONFIGURATION_ERROR',
      'RateHawk sandbox configuration is invalid.',
      503,
    );
  }

  if (base.protocol !== 'https:' || base.hostname !== SANDBOX_HOST || base.pathname !== '/' || base.search || base.hash) {
    throw new RateHawkServiceError(
      'RATEHAWK_CONFIGURATION_ERROR',
      'The RateHawk client is restricted to the official sandbox host.',
      503,
    );
  }

  if (!Number.isInteger(config.timeoutMs) || config.timeoutMs < 1 || config.timeoutMs > 60000) {
    throw new RateHawkServiceError(
      'RATEHAWK_CONFIGURATION_ERROR',
      'RateHawk timeout configuration must be between 1 and 60000 milliseconds.',
      503,
    );
  }
}

function createBasicAuthorizationHeader() {
  assertConfiguration();
  const credentials = Buffer.from(`${config.keyId}:${config.apiKey}`, 'utf8').toString('base64');
  return `Basic ${credentials}`;
}

function normalizeEndpoints(payload) {
  if (!payload || typeof payload !== 'object' || payload.status !== 'ok' || payload.error != null || !Array.isArray(payload.data)) {
    throw new RateHawkServiceError(
      'RATEHAWK_UNEXPECTED_RESPONSE',
      'RateHawk returned an unexpected endpoint discovery response.',
      502,
    );
  }

  const endpoints = payload.data.map((item) => {
    if (!item || typeof item !== 'object' || typeof item.endpoint !== 'string' || typeof item.is_active !== 'boolean' || typeof item.is_limited !== 'boolean') {
      throw new RateHawkServiceError(
        'RATEHAWK_UNEXPECTED_RESPONSE',
        'RateHawk returned an unexpected endpoint discovery response.',
        502,
      );
    }

    const endpoint = {
      endpoint: item.endpoint,
      is_active: item.is_active,
      is_limited: item.is_limited,
    };

    if (Number.isFinite(item.requests_number)) endpoint.requests_number = item.requests_number;
    if (Number.isFinite(item.seconds_number)) endpoint.seconds_number = item.seconds_number;
    return endpoint;
  });

  return { endpoints, total: endpoints.length };
}

async function getPermittedEndpoints() {
  assertConfiguration();
  const url = new URL(OVERVIEW_PATH, config.baseUrl);
  let response;

  try {
    response = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: createBasicAuthorizationHeader(),
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(config.timeoutMs),
      redirect: 'error',
    });
  } catch (error) {
    if (error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      throw new RateHawkServiceError(
        'RATEHAWK_TIMEOUT',
        'RateHawk sandbox did not respond before the request timed out.',
        504,
      );
    }

    throw new RateHawkServiceError(
      'RATEHAWK_NETWORK_ERROR',
      'Could not connect to the RateHawk sandbox.',
      502,
    );
  }

  if (!response.ok) {
    try { await response.body?.cancel(); } catch { /* Ignore body cleanup failures. */ }

    if (response.status === 401 || response.status === 403) {
      throw new RateHawkServiceError(
        'RATEHAWK_AUTH_FAILED',
        'RateHawk rejected the configured sandbox credentials or access.',
        502,
      );
    }

    throw new RateHawkServiceError(
      'RATEHAWK_UPSTREAM_ERROR',
      'RateHawk sandbox returned an unsuccessful response.',
      502,
    );
  }

  let payload;
  try {
    payload = await response.json();
  } catch (error) {
    if (error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      throw new RateHawkServiceError(
        'RATEHAWK_TIMEOUT',
        'RateHawk sandbox did not finish responding before the request timed out.',
        504,
      );
    }

    throw new RateHawkServiceError(
      'RATEHAWK_UNEXPECTED_RESPONSE',
      'RateHawk returned an unreadable endpoint discovery response.',
      502,
    );
  }

  return normalizeEndpoints(payload);
}

module.exports = {
  hasCredentials,
  createBasicAuthorizationHeader,
  getPermittedEndpoints,
  RateHawkServiceError,
};
