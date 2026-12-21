const express = require('express');
const {
  register,
  login,
  loginGoogle,
  me,
  verifyEmail,
  resendVerification,
  updateEmail,
  markHomeReached,
  checkEmail,
  checkPhone,
  sendPhoneOtp,
  verifyPhoneOtp,
} = require('../controllers/authController');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

router.post('/register', register);
router.post('/check-email', checkEmail);
router.post('/check-phone', checkPhone);
router.post('/login', login);
router.post('/google', loginGoogle);
router.post('/phone/send-otp', sendPhoneOtp);
router.post('/phone/verify-otp', verifyPhoneOtp);
router.get('/me', requireAuth, me);
router.post('/verify-email', requireAuth, verifyEmail);
router.post('/resend-verification', requireAuth, resendVerification);
router.patch('/email', requireAuth, updateEmail);
router.post('/email', requireAuth, updateEmail);
router.post('/home-reached', requireAuth, markHomeReached);

module.exports = router;