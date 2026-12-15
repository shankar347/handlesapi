const express = require('express');
const { requireAuth, requireFullyVerified } = require('../middleware/auth');
const {
  listConversations,
  getMessages,
  sendMessage,
  startConversation,
  unmatchConversation,
  hideConversation,
  clearMessages,
  deleteMessages,
} = require('../controllers/chatController');

const router = express.Router();

router.use(requireAuth, requireFullyVerified);
router.get('/conversations', listConversations);
router.post('/conversations', startConversation);
router.get('/conversations/:id/messages', getMessages);
router.post('/conversations/:id/messages', sendMessage);
router.post('/conversations/:id/unmatch', unmatchConversation);
router.post('/conversations/:id/hide', hideConversation);
router.post('/conversations/:id/clear', clearMessages);
router.post('/conversations/:id/messages/delete', deleteMessages);

module.exports = router;