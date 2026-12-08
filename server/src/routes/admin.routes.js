const express = require('express');
const requireAdmin = require('../middleware/admin-auth.middleware');
const { getStatus, syncReferences, previewInventory, startImport, getErrors } = require('../controllers/admin.controller');

const router = express.Router();
router.use(requireAdmin);
router.get('/status', getStatus);
router.post('/reference/sync', syncReferences);
router.post('/inventory/preview', previewInventory);
router.post('/inventory/import', startImport);
router.get('/sync-errors', getErrors);

module.exports = router;
