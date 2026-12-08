const express = require('express');
const { getOverview } = require('../controllers/ratehawk.controller');

const router = express.Router();

router.get('/overview', getOverview);

module.exports = router;
