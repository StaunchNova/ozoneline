const config = require('../config/ratehawk');
const { createBasicAuthorizationHeader, RateHawkServiceError } = require('./ratehawk.service');

const ALLOWED_REQUESTS = Object.freeze({
  staticData: { method: 'GET', path: '/api/b2b/v3/hotel/static/' },
  filterValues: { method: 'GET', path: '/api/content/v1/filter_values' },
  regionsDump: { method: 'GET', path: '/api/b2b/v3/hotel/region/dump/' },
  hotelIdsByFilter: { method: 'POST', path: '/api/content/v1/hotel_ids_by_filter/' },
  hotelContentByIds: { method: 'POST', path: '/api/content/v1/hotel_content_by_ids/' },
});

async function requestRateHawk(requestName, body) {
  const request = ALLOWED_REQUESTS[requestName];
  if (!request) throw new Error('Unsupported internal RateHawk operation.');
  const response = await fetch(new URL(request.path, config.baseUrl), {
    method: request.method,
    headers: {
      Authorization: createBasicAuthorizationHeader(),
      Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(config.timeoutMs),
    redirect: 'error',
  }).catch((error) => {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      throw new RateHawkServiceError('RATEHAWK_TIMEOUT', 'RateHawk sandbox request timed out.', 504);
    }
    throw new RateHawkServiceError('RATEHAWK_NETWORK_ERROR', 'Could not connect to the RateHawk sandbox.', 502);
  });

  if (!response.ok) {
    try { await response.body?.cancel(); } catch { /* Ignore cleanup failures. */ }
    if (response.status === 401 || response.status === 403) {
      throw new RateHawkServiceError('RATEHAWK_AUTH_FAILED', 'RateHawk rejected the configured sandbox credentials or access.', 502);
    }
    throw new RateHawkServiceError('RATEHAWK_UPSTREAM_ERROR', 'RateHawk sandbox returned an unsuccessful response.', 502);
  }

  try {
    const payload = await response.json();
    if (!payload || payload.status !== 'ok' || payload.error) {
      throw new RateHawkServiceError('RATEHAWK_UPSTREAM_ERROR', 'RateHawk sandbox did not complete the request.', 502);
    }
    return payload;
  } catch (error) {
    if (error instanceof RateHawkServiceError) throw error;
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      throw new RateHawkServiceError('RATEHAWK_TIMEOUT', 'RateHawk sandbox response timed out.', 504);
    }
    throw new RateHawkServiceError('RATEHAWK_UNEXPECTED_RESPONSE', 'RateHawk returned an unreadable response.', 502);
  }
}

module.exports = { ALLOWED_REQUESTS, requestRateHawk };
