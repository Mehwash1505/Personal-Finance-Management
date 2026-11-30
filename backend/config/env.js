const { MIN_KEY_LENGTH } = require('../utils/encryption.js');

const assertRequiredSecrets = (env = process.env) => {
  const missing = ['JWT_SECRET', 'ENCRYPTION_KEY'].filter((name) => !env[name]);

  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }

  if (env.ENCRYPTION_KEY.length < MIN_KEY_LENGTH) {
    throw new Error(`ENCRYPTION_KEY must be at least ${MIN_KEY_LENGTH} characters`);
  }

  if (env.ENCRYPTION_KEY === env.JWT_SECRET) {
    throw new Error('ENCRYPTION_KEY must differ from JWT_SECRET');
  }
};

module.exports = { assertRequiredSecrets };
