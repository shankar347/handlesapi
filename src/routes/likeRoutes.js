const express = require('express');
const { requireAuth, requireFullyVerified } = require('../middleware/auth');
const {
  status,
  received,
  sent,
  likeProfile,
  passProfile,
  undoSwipe,
} = require('../controllers/likeController');

const router = express.Router();

router.use(requireAuth, requireFullyVerified);
router.get('/status', status);
router.get('/received', received);
router.get('/sent', sent);
router.post('/pass', passProfile);
router.post('/undo', undoSwipe);
router.post('/', likeProfile);

module.exports = router;