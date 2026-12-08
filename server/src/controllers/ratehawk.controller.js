const { getPermittedEndpoints, RateHawkServiceError } = require('../services/ratehawk.service');

async function getOverview(_req, res) {
  try {
    const result = await getPermittedEndpoints();
    return res.status(200).json({
      status: 'ok',
      data: result,
    });
  } catch (error) {
    if (error instanceof RateHawkServiceError) {
      return res.status(error.httpStatus).json({
        status: 'error',
        error: {
          code: error.code,
          message: error.message,
        },
      });
    }

    return res.status(502).json({
      status: 'error',
      error: {
        code: 'RATEHAWK_REQUEST_FAILED',
        message: 'The RateHawk endpoint discovery request could not be completed.',
      },
    });
  }
}

module.exports = { getOverview };
