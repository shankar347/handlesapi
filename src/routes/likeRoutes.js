const express = require('express');
const { requireAuth, requireFullyVerified } = require('../middleware/auth');
const { status, received, sent, likeProfile } = require('../controllers/likeController');

const router = express.Router();

router.use(requireAuth, requireFullyVerified);
router.get('/status', status);
router.get('/received', received);
router.get('/sent', sent);
router.post('/', likeProfile);

module.exports = router;