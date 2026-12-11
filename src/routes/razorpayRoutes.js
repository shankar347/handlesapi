const express = require('express');
const { requireAuth, requireEmailVerified } = require('../middleware/auth');
const {
  createOrder,
  verifyPayment,
} = require('../controllers/razorpayController');

const router = express.Router();

router.use(requireAuth, requireEmailVerified);

router.post('/create-order', createOrder);
router.post('/verify-payment', verifyPayment);

module.exports = router;