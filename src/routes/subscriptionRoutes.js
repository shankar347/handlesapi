const express = require('express');
const { requireAuth, requireEmailVerified } = require('../middleware/auth');
const {
  getMine,
  listPackages,
  purchase,
  cancel,
  createOrder,
  verifyPayment,
  activateBoost,
} = require('../controllers/subscriptionController');
const { listAvailable } = require('../controllers/couponController');

const router = express.Router();

router.use(requireAuth, requireEmailVerified);
router.get('/me', getMine);
router.get('/packages', listPackages);
router.get('/coupons', listAvailable);
router.post('/purchase', purchase);
router.post('/boost', activateBoost);
router.post('/razorpay/order', createOrder);
router.post('/razorpay/verify', verifyPayment);
router.post('/cancel', cancel);

module.exports = router;
