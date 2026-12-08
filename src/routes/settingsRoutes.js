const express = require('express');
const { requireAuth } = require('../middleware/auth');
const {
  getSettings,
  patchPrivacy,
  patchDiscovery,
  patchPause,
  deleteAccount,
} = require('../controllers/settingsController');
const {
  listBlocked,
  blockUser,
  unblockUser,
} = require('../controllers/blockController');

const router = express.Router();

router.use(requireAuth);
router.get('/', getSettings);
router.patch('/privacy', patchPrivacy);
router.patch('/discovery', patchDiscovery);
router.patch('/pause', patchPause);
router.delete('/account', deleteAccount);

router.get('/blocked-users', listBlocked);
router.post('/blocked-users', blockUser);
router.delete('/blocked-users/:userId', unblockUser);

module.exports = router;
