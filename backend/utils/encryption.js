const crypto = require('crypto');

const ALGORITHM = 'aes-256-gcm';
const CURRENT_PREFIX = 'enc:v2:';
const LEGACY_PREFIX = 'enc:v1:';
const HKDF_SALT = 'veritas-pfm-encryption';
const HKDF_INFO = 'plaid-access-token';
const MIN_KEY_LENGTH = 32;

const getEncryptionKey = () => {
  const secret = process.env.ENCRYPTION_KEY;

  if (!secret || secret.length < MIN_KEY_LENGTH) {
    throw new Error(`ENCRYPTION_KEY must be set to at least ${MIN_KEY_LENGTH} characters`);
  }

  return Buffer.from(crypto.hkdfSync('sha256', secret, HKDF_SALT, HKDF_INFO, 32));
};

// Legacy tokens were sealed with SHA-256(JWT_SECRET). Only needed until they are migrated.
const getLegacyKey = () => {
  if (!process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET is required to decrypt legacy Plaid tokens');
  }

  return crypto.createHash('sha256').update(process.env.JWT_SECRET).digest();
};

const seal = (key, plainText) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return `${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
};

const open = (key, payload) => {
  const [ivB64, tagB64, dataB64] = payload.split(':');
  const decipher = crypto.createDecipheriv(ALGORITHM, key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));

  return Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64')),
    decipher.final(),
  ]).toString('utf8');
};

const encrypt = (plainText) => {
  if (!plainText) return plainText;

  return `${CURRENT_PREFIX}${seal(getEncryptionKey(), plainText)}`;
};

// Values without a known prefix are legacy plain-text tokens and are returned as-is.
const decrypt = (value) => {
  if (!value) return value;

  if (value.startsWith(CURRENT_PREFIX)) {
    return open(getEncryptionKey(), value.slice(CURRENT_PREFIX.length));
  }

  if (value.startsWith(LEGACY_PREFIX)) {
    return open(getLegacyKey(), value.slice(LEGACY_PREFIX.length));
  }

  return value;
};

// Returns the value re-sealed under ENCRYPTION_KEY, or the same value if it already is.
const migrateToCurrent = (value) => {
  if (!value || value.startsWith(CURRENT_PREFIX)) return value;

  return encrypt(decrypt(value));
};

module.exports = { encrypt, decrypt, migrateToCurrent, MIN_KEY_LENGTH };
