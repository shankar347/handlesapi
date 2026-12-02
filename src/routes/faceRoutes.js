const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { verifyFace, skipFace } = require('../controllers/faceController');

const router = express.Router();

router.use(requireAuth);
router.post('/verify', verifyFace);
router.post('/skip', skipFace);

module.exports = router;