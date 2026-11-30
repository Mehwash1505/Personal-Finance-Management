const crypto = require('crypto');
const { encrypt, decrypt, migrateToCurrent } = require('../utils/encryption');
const { assertRequiredSecrets } = require('../config/env');

const JWT_SECRET = 'jwt-secret-for-tests';
const ENCRYPTION_KEY = 'encryption-key-for-tests-0123456789';

// Reproduces the enc:v1 format written before ENCRYPTION_KEY existed.
const sealLegacy = (plainText, jwtSecret) => {
  const key = crypto.createHash('sha256').update(jwtSecret).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return `enc:v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
};

beforeEach(() => {
  process.env.JWT_SECRET = JWT_SECRET;
  process.env.ENCRYPTION_KEY = ENCRYPTION_KEY;
});

describe('ENCRYPTION_KEY separation', () => {
  it('keeps decrypting new tokens after JWT_SECRET is rotated', () => {
    const sealed = encrypt('access-token-abc');

    process.env.JWT_SECRET = 'rotated-jwt-secret';

    expect(decrypt(sealed)).toBe('access-token-abc');
  });

  it('cannot decrypt new tokens with a different ENCRYPTION_KEY', () => {
    const sealed = encrypt('access-token-abc');

    process.env.ENCRYPTION_KEY = 'another-encryption-key-0123456789abc';

    expect(() => decrypt(sealed)).toThrow();
  });

  it('refuses to encrypt when ENCRYPTION_KEY is missing', () => {
    delete process.env.ENCRYPTION_KEY;

    expect(() => encrypt('access-token-abc')).toThrow('ENCRYPTION_KEY');
  });

  it('refuses to encrypt when ENCRYPTION_KEY is shorter than 32 characters', () => {
    process.env.ENCRYPTION_KEY = 'too-short';

    expect(() => encrypt('access-token-abc')).toThrow('ENCRYPTION_KEY');
  });
});

describe('legacy enc:v1 compatibility', () => {
  it('decrypts legacy tokens sealed with the JWT_SECRET-derived key', () => {
    const legacy = sealLegacy('legacy-plaid-token', JWT_SECRET);

    expect(decrypt(legacy)).toBe('legacy-plaid-token');
  });

  it('fails to decrypt legacy tokens once JWT_SECRET changes', () => {
    const legacy = sealLegacy('legacy-plaid-token', JWT_SECRET);

    process.env.JWT_SECRET = 'rotated-jwt-secret';

    expect(() => decrypt(legacy)).toThrow();
  });

  it('refuses to decrypt legacy tokens when JWT_SECRET is missing', () => {
    const legacy = sealLegacy('legacy-plaid-token', JWT_SECRET);

    delete process.env.JWT_SECRET;

    expect(() => decrypt(legacy)).toThrow('JWT_SECRET');
  });

  it('still returns plain-text values unchanged', () => {
    expect(decrypt('plain-token')).toBe('plain-token');
  });
});

describe('migrateToCurrent', () => {
  it('re-seals a legacy token under ENCRYPTION_KEY', () => {
    const legacy = sealLegacy('legacy-plaid-token', JWT_SECRET);

    const migrated = migrateToCurrent(legacy);

    expect(migrated.startsWith('enc:v2:')).toBe(true);
    expect(decrypt(migrated)).toBe('legacy-plaid-token');
  });

  it('keeps the migrated token readable after JWT_SECRET is rotated', () => {
    const migrated = migrateToCurrent(sealLegacy('legacy-plaid-token', JWT_SECRET));

    process.env.JWT_SECRET = 'rotated-jwt-secret';

    expect(decrypt(migrated)).toBe('legacy-plaid-token');
  });

  it('encrypts plain-text tokens that were stored without encryption', () => {
    const migrated = migrateToCurrent('plain-token');

    expect(migrated.startsWith('enc:v2:')).toBe(true);
    expect(decrypt(migrated)).toBe('plain-token');
  });

  it('leaves current tokens and empty values untouched', () => {
    const current = encrypt('access-token-abc');

    expect(migrateToCurrent(current)).toBe(current);
    expect(migrateToCurrent(null)).toBeNull();
    expect(migrateToCurrent('')).toBe('');
  });
});

describe('assertRequiredSecrets', () => {
  const validEnv = () => ({ JWT_SECRET, ENCRYPTION_KEY });

  it('passes when both secrets are present and distinct', () => {
    expect(() => assertRequiredSecrets(validEnv())).not.toThrow();
  });

  it('fails when JWT_SECRET is missing', () => {
    const env = validEnv();
    delete env.JWT_SECRET;

    expect(() => assertRequiredSecrets(env)).toThrow('JWT_SECRET');
  });

  it('fails when ENCRYPTION_KEY is missing', () => {
    const env = validEnv();
    delete env.ENCRYPTION_KEY;

    expect(() => assertRequiredSecrets(env)).toThrow('ENCRYPTION_KEY');
  });

  it('fails when ENCRYPTION_KEY is reused from JWT_SECRET', () => {
    const shared = 'shared-secret-value-that-is-long-enough';

    expect(() => assertRequiredSecrets({ JWT_SECRET: shared, ENCRYPTION_KEY: shared })).toThrow(
      'must differ'
    );
  });

  it('fails when ENCRYPTION_KEY is too short', () => {
    expect(() => assertRequiredSecrets({ JWT_SECRET, ENCRYPTION_KEY: 'short' })).toThrow(
      'at least 32'
    );
  });
});
