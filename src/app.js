const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const env = require('./config/env');
const { ensureDatabase } = require('./config/database');
const apiRoutes = require('./routes');
const { notFoundHandler, errorHandler } = require('./middleware/errorHandler');

const app = express();

app.use(
  helmet({
    // Mobile clients hit the API over LAN HTTP during development.
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  }),
);
app.use(
  cors({
    origin: (origin, callback) => {
      // React Native often sends no Origin; Metro / Flipper may send one.
      if (
        !origin
        || env.corsOrigins.includes(origin)
        || env.corsOrigins.includes('*')
        || !env.isProduction
      ) {
        callback(null, true);
        return;
      }
      callback(new Error('Not allowed by CORS'));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Accept'],
  }),
);
app.use(express.json({ limit: '12mb' }));
app.use(express.urlencoded({ extended: true, limit: '12mb' }));
app.use(morgan(env.isProduction ? 'combined' : 'dev'));
app.use(
  '/uploads',
  express.static(path.resolve(__dirname, '../uploads'), {
    maxAge: env.isProduction ? '1d' : 0,
    fallthrough: true,
  }),
);

// Public profile share preview (Universal Links / App Links fallback).
app.get('/profile/share/:token', async (req, res, next) => {
  try {
    await ensureDatabase();
  } catch (_) {
    /* still try */
  }
  const { renderSharedProfilePage } = require('./controllers/profileController');
  return renderSharedProfilePage(req, res, next);
});

// Connect (or reuse) Mongo before any route that uses Mongoose.
app.use(async (req, res, next) => {
  if (req.path === '/' || req.path === `${env.apiPrefix}/health`) {
    try {
      await ensureDatabase();
    } catch (_) {
      // Health reports DB status; root stays reachable.
    }
    return next();
  }

  try {
    await ensureDatabase();
    return next();
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('MongoDB unavailable:', error.message);
    return res.status(503).json({
      success: false,
      message:
        'Database unavailable. Set MONGO_URI / MONGODB_URI on Vercel and allow 0.0.0.0/0 in Atlas Network Access.',
      data: { error: error.message },
      pagination: null,
    });
  }
});

app.get('/', (req, res) => {
  res.json({
    success: true,
    message: 'Handles dating platform API',
    data: {
      version: 'v1',
      health: `${env.apiPrefix}/health`,
    },
    pagination: null,
  });
});

app.get('/media/:id', async (req, res, next) => {
  try {
    if (!/^[a-f0-9]{24}$/i.test(req.params.id)) return res.status(404).end();
    const Media = require('./models/Media');
    const media = await Media.findById(req.params.id).select('mime data').lean();
    if (!media?.data) return res.status(404).end();
    const body = Buffer.isBuffer(media.data) ? media.data : Buffer.from(media.data.buffer || media.data);
    res.set('Content-Type', media.mime || 'image/jpeg');
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    return res.send(body);
  } catch (error) {
    return next(error);
  }
});

app.use(env.apiPrefix, apiRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
