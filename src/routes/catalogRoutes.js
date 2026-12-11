const express = require('express');
const {
  listCatalog,
  listCityCatalog,
  serveAssetFile,
} = require('../controllers/catalogController');

const router = express.Router();

router.get('/', listCatalog);
router.get('/cities', listCityCatalog);
router.get('/file/:key', serveAssetFile);

module.exports = router;
