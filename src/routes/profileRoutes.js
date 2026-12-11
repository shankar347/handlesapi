const express = require('express');
const {
  getMyProfile,
  updateMyProfile,
  uploadPhotos,
  uploadPhotoOnly,
  deletePhoto,
  reorderPhotos,
  setPrimaryPhoto,
  uploadProfileVideo,
  deleteProfileVideo,
  uploadProfileVoice,
  deleteProfileVoice,
  createOrGetShareLink,
  patchShareStatus,
  getSharedProfile,
} = require('../controllers/profileController');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

router.get('/me', requireAuth, getMyProfile);
router.patch('/me', requireAuth, updateMyProfile);
router.post('/photos', requireAuth, uploadPhotos);
router.post('/photos/upload', requireAuth, uploadPhotoOnly);
router.delete('/photos/:photoId', requireAuth, deletePhoto);
router.patch('/photos/reorder', requireAuth, reorderPhotos);
router.patch('/photos/:photoId/primary', requireAuth, setPrimaryPhoto);
router.post('/video', requireAuth, uploadProfileVideo);
router.delete('/video', requireAuth, deleteProfileVideo);
router.post('/voice-prompt', requireAuth, uploadProfileVoice);
router.delete('/voice-prompt', requireAuth, deleteProfileVoice);
router.post('/share', requireAuth, createOrGetShareLink);
router.patch('/share/status', requireAuth, patchShareStatus);
router.get('/share/:token', getSharedProfile);

module.exports = router;
