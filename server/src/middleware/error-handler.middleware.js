function errorHandler(err, _req, res, _next) {
  const status = Number.isInteger(err.status) ? err.status
    : Number.isInteger(err.httpStatus) ? err.httpStatus
      : err.code === 'DATABASE_NOT_CONFIGURED' ? 503 : 500;

  if (status >= 500) {
    // Do not log exception objects: they may contain request or credential details.
    console.error('Unhandled server error.');
  }

  const isSafeServiceError = Boolean(err.code && (/^RATEHAWK_[A-Z_]+$/.test(err.code) || err.code === 'DATABASE_NOT_CONFIGURED'));
  res.status(status).json({
    status: 'error',
    error: {
      ...(isSafeServiceError ? { code: err.code } : {}),
      message: status >= 500 && !isSafeServiceError ? 'An unexpected server error occurred.' : err.message,
    },
  });
}

module.exports = errorHandler;
