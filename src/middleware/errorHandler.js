const { failure } = require('../utils/apiResponse');

const notFoundHandler = (req, res) =>
  failure(res, {
    message: `Route not found: ${req.method} ${req.originalUrl}`,
    statusCode: 404,
  });

const friendlyDuplicateMessage = (err) => {
  const key = Object.keys(err.keyPattern || err.keyValue || {})[0] || '';
  if (key === 'phone') return 'Phone number already registered';
  if (key === 'email') return 'Email already registered';
  return 'This account already exists. Try signing in.';
};

const errorHandler = (err, req, res, next) => {
  if (res.headersSent) {
    return next(err);
  }

  // Mongo duplicate key — never leak raw E11000 to clients.
  if (err?.code === 11000 || /E11000|duplicate key/i.test(String(err?.message || ''))) {
    return failure(res, {
      message: friendlyDuplicateMessage(err),
      statusCode: 409,
    });
  }

  const statusCode = err.statusCode || 500;
  const message =
    statusCode === 500 && process.env.NODE_ENV === 'production'
      ? 'Internal server error'
      : err.message || 'Internal server error';

  if (process.env.NODE_ENV !== 'production') {
    // eslint-disable-next-line no-console
    console.error(err);
  }

  return failure(res, { message, statusCode, data: err.details || null });
};

module.exports = {
  notFoundHandler,
  errorHandler,
};
