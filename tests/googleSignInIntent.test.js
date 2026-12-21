const {
  GOOGLE_ACCOUNT_NOT_FOUND,
  googleSignInIntent,
} = require('../src/utils/googleSignInIntent');

describe('googleSignInIntent', () => {
  test('treats missing mode as login so unknown Gmail cannot auto-create', () => {
    expect(googleSignInIntent(undefined)).toBe('login');
    expect(googleSignInIntent('')).toBe('login');
    expect(googleSignInIntent('login')).toBe('login');
  });

  test('only signup mode creates a new account', () => {
    expect(googleSignInIntent('signup')).toBe('signup');
    expect(googleSignInIntent('SIGNUP')).toBe('signup');
  });

  test('login-missing copy points people to sign up', () => {
    expect(GOOGLE_ACCOUNT_NOT_FOUND.statusCode).toBe(404);
    expect(GOOGLE_ACCOUNT_NOT_FOUND.data.code).toBe('GOOGLE_ACCOUNT_NOT_FOUND');
    expect(GOOGLE_ACCOUNT_NOT_FOUND.message.toLowerCase()).toContain('sign up');
  });
});
