const express = require('express');
const healthRoutes = require('./healthRoutes');
const authRoutes = require('./authRoutes');
const profileRoutes = require('./profileRoutes');
const chatRoutes = require('./chatRoutes');
const notificationRoutes = require('./notificationRoutes');
const discoverRoutes = require('./discoverRoutes');
const likeRoutes = require('./likeRoutes');
const faceRoutes = require('./faceRoutes');
const subscriptionRoutes = require('./subscriptionRoutes');
const adminRoutes = require('./adminRoutes');
const settingsRoutes = require('./settingsRoutes');
const razorpayRoutes = require('./razorpayRoutes');
const catalogRoutes = require('./catalogRoutes');
const { requireAuth, requireEmailVerified } = require('../middleware/auth');
const {
  createOrder: createRazorpayOrder,
  verifyPayment: verifyRazorpayPayment,
} = require('../controllers/razorpayController');

const router = express.Router();

router.use('/health', healthRoutes);
router.use('/catalog', catalogRoutes);
router.use('/auth', authRoutes);
router.use('/profile', profileRoutes);
router.use('/settings', settingsRoutes);
router.use('/chat', chatRoutes);
router.use('/notifications', notificationRoutes);
router.use('/discover', discoverRoutes);
router.use('/likes', likeRoutes);
router.use('/face', faceRoutes);
router.use('/subscriptions', subscriptionRoutes);
router.use('/payments', razorpayRoutes);
router.post('/create-order', requireAuth, requireEmailVerified, createRazorpayOrder);
router.post('/verify-payment', requireAuth, requireEmailVerified, verifyRazorpayPayment);
router.use('/admin', adminRoutes);

module.exports = router;
