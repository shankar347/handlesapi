const express = require('express');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const {
  summary,
  listUsers,
  listDeletedAccounts,
  userDetail,
  listSubscriptions,
  listMatches,
  patchSettings,
  broadcastPush,
  grantPackage,
  onboardUser,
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
const {
  listCoupons,
  createCoupon,
  updateCoupon,
  deleteCoupon,
} = require('../controllers/adminCouponController');

const router = express.Router();

router.use(requireAuth, requireAdmin);
router.get('/summary', summary);
router.get('/users', listUsers);
router.post('/users/onboard', onboardUser);
router.get('/deleted-accounts', listDeletedAccounts);
router.get('/users/:id', userDetail);
router.post('/users/:id/grant-package', grantPackage);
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
router.get('/coupons', listCoupons);
router.post('/coupons', createCoupon);
router.put('/coupons/:id', updateCoupon);
router.delete('/coupons/:id', deleteCoupon);

module.exports = router;
