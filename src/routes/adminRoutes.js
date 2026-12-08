const express = require('express');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const {
  summary,
  listUsers,
  userDetail,
  listSubscriptions,
  listMatches,
  patchSettings,
  broadcastPush,
} = require('../controllers/adminController');
const {
  packageStats,
  listPackages,
  getPackage,
  createPackage,
  updatePackage,
  patchPackageStatus,
  removePackage,
  listPayments,
} = require('../controllers/adminPackageController');

const router = express.Router();

router.use(requireAuth, requireAdmin);
router.get('/summary', summary);
router.get('/users', listUsers);
router.get('/users/:id', userDetail);
router.get('/subscriptions', listSubscriptions);
router.get('/matches', listMatches);
router.patch('/settings', patchSettings);
router.post('/push/broadcast', broadcastPush);

router.get('/subscription-packages/stats', packageStats);
router.get('/subscription-packages', listPackages);
router.post('/subscription-packages', createPackage);
router.get('/subscription-packages/:id', getPackage);
router.put('/subscription-packages/:id', updatePackage);
router.patch('/subscription-packages/:id/status', patchPackageStatus);
router.delete('/subscription-packages/:id', removePackage);
router.get('/payments', listPayments);

module.exports = router;
