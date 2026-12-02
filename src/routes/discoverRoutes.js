const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { listDiscover, getDiscoverProfile } = require('../controllers/discoverController');

const router = express.Router();

router.use(requireAuth);
router.get('/', listDiscover);
router.get('/:userId', getDiscoverProfile);

module.exports = router;