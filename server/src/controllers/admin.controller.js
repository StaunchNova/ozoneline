const { syncReferenceData, discoverInventory, getAdminStatus, startControlledImport, getSyncErrors } = require('../services/hotel-static.service');

function sendAction(action) {
  return async (req, res, next) => {
    try {
      const data = await action(req);
      return res.status(200).json({ status: 'ok', data });
    } catch (error) {
      return next(error);
    }
  };
}

const getStatus = sendAction(() => getAdminStatus());
const syncReferences = sendAction(() => syncReferenceData());
const previewInventory = sendAction(() => discoverInventory());
const startImport = sendAction((req) => startControlledImport(req.body || {}));
const getErrors = sendAction(() => getSyncErrors());

module.exports = { getStatus, syncReferences, previewInventory, startImport, getErrors };
