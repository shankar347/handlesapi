const GOOGLE_ACCOUNT_NOT_FOUND = {
  message: 'No account for this Google email. Use sign up to continue.',
  statusCode: 404,
  data: { code: 'GOOGLE_ACCOUNT_NOT_FOUND' },
};

const googleSignInIntent = (mode) =>
  String(mode || '').toLowerCase() === 'signup' ? 'signup' : 'login';

module.exports = {
  GOOGLE_ACCOUNT_NOT_FOUND,
  googleSignInIntent,
};
