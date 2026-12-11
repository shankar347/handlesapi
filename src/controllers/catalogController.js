const { success, failure } = require('../utils/apiResponse');
const { listAssets, listCities, loadAssetFile } = require('../services/appAssetService');

const listCatalog = async (req, res, next) => {
  try {
    const kind = String(req.query.kind || '').trim() || undefined;
    const assets = await listAssets({ kind });
    return success(res, {
      message: 'App assets',
      data: { assets },
    });
  } catch (error) {
    return next(error);
  }
};

const listCityCatalog = async (req, res, next) => {
  try {
    const cities = await listCities();
    return success(res, {
      message: 'City catalog',
      data: { cities },
    });
  } catch (error) {
    return next(error);
  }
};

const serveAssetFile = async (req, res, next) => {
  try {
    const file = await loadAssetFile(req.params.key);
    if (!file) {
      return failure(res, { message: 'Asset not found', statusCode: 404 });
    }
    res.set('Content-Type', file.mime);
    res.set('Content-Length', String(file.size));
    res.set('Cache-Control', 'public, max-age=604800, immutable');
    res.set('Cross-Origin-Resource-Policy', 'cross-origin');
    return res.send(file.body);
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  listCatalog,
  listCityCatalog,
  serveAssetFile,
};
