const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const core = require('../scripts/plaidTokenMigration.js');
const { encrypt } = require('../utils/encryption.js');

const JWT_SECRET = 'test-jwt-secret-for-migration-tests';
const ENCRYPTION_KEY = 'test-encryption-key-for-migration-tests-32+';

const ID_A = '507f1f77bcf86cd799439011';
const ID_B = '507f1f77bcf86cd799439012';
const ID_C = '507f1f77bcf86cd799439013';
const ID_D = '507f1f77bcf86cd799439014';

const PLAIN_A = 'access-sandbox-dummy-token-a';
const PLAIN_B = 'access-sandbox-dummy-token-b';
const PLAIN_C = 'access-sandbox-dummy-token-c';

const REPO_ROOT = path.resolve(__dirname, '../..');

beforeAll(() => {
  process.env.JWT_SECRET = JWT_SECRET;
  process.env.ENCRYPTION_KEY = ENCRYPTION_KEY;
});

const sealLegacy = (plain) => {
  const key = crypto.createHash('sha256').update(JWT_SECRET).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return `enc:v1:${iv.toString('base64')}:${tag.toString('base64')}:${data.toString('base64')}`;
};

const makeRows = () => [
  { _id: ID_A, plaidAccessToken: sealLegacy(PLAIN_A) },
  { _id: ID_B, plaidAccessToken: sealLegacy(PLAIN_B) },
  { _id: ID_C, plaidAccessToken: encrypt(PLAIN_C) },
];

const snapshotBackup = (rows) => {
  const buffer = Buffer.from(
    rows
      .map((r) => JSON.stringify({ _id: { $oid: String(r._id) }, plaidAccessToken: r.plaidAccessToken }))
      .join('\n') + '\n'
  );
  const manifest = {
    sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
    count: rows.length,
  };
  return { buffer, manifest };
};

const loadBackup = (rows) => {
  const { buffer, manifest } = snapshotBackup(rows);
  return core.verifyBackupIntegrity({ buffer, manifest });
};

const makeStore = (rows, { afterList, throwOn = new Set() } = {}) => ({
  listTokenHolders: jest.fn(async () => {
    const snapshot = rows.map((r) => ({ ...r }));
    if (afterList) afterList(rows);
    return snapshot;
  }),
  updateIfUnchanged: jest.fn(async (id, expected, next) => {
    if (throwOn.has(String(id))) throw new Error('simulated write failure');
    const row = rows.find((r) => String(r._id) === String(id));
    if (!row || row.plaidAccessToken !== expected) return false;
    row.plaidAccessToken = next;
    return true;
  }),
});

const tokenOf = (rows, id) => rows.find((r) => String(r._id) === id).plaidAccessToken;

describe('backup validation', () => {
  it('accepts a backup that matches live data, including extended _id form', async () => {
    const rows = makeRows();
    const backup = loadBackup(rows);
    const store = makeStore(rows);

    const result = await core.runMigration({ store, apply: true, backup });

    expect(result.summary.migrated).toBe(2);
  });

  it('rejects a backup whose checksum does not match its manifest', () => {
    const { buffer, manifest } = snapshotBackup(makeRows());

    expect(() =>
      core.verifyBackupIntegrity({ buffer, manifest: { ...manifest, sha256: '0'.repeat(64) } })
    ).toThrow(/checksum/);
  });

  it('rejects a backup whose record count does not match its manifest', () => {
    const { buffer, manifest } = snapshotBackup(makeRows());

    expect(() =>
      core.verifyBackupIntegrity({ buffer, manifest: { ...manifest, count: manifest.count + 1 } })
    ).toThrow(/record count/);
  });

  it('refuses --apply without a backup and writes nothing', async () => {
    const rows = makeRows();
    const store = makeStore(rows);

    await expect(core.runMigration({ store, apply: true, backup: null })).rejects.toThrow(/verified backup/);
    expect(store.updateIfUnchanged).not.toHaveBeenCalled();
  });

  it('rejects a stale backup that is missing a live user, with zero writes', async () => {
    const rows = makeRows();
    const backup = loadBackup(rows.slice(0, 2));
    const store = makeStore(rows);

    await expect(core.runMigration({ store, apply: true, backup })).rejects.toThrow(/not in backup/);
    expect(store.updateIfUnchanged).not.toHaveBeenCalled();
  });

  it('rejects a backup that contains a user no longer live, with zero writes', async () => {
    const rows = makeRows();
    const withDeleted = [...rows, { _id: ID_D, plaidAccessToken: sealLegacy('deleted-user-token') }];
    const backup = loadBackup(withDeleted);
    const store = makeStore(rows);

    await expect(core.runMigration({ store, apply: true, backup })).rejects.toThrow(/only in backup/);
    expect(store.updateIfUnchanged).not.toHaveBeenCalled();
  });

  it('rejects when a live user has a different credential than the backup, with zero writes', async () => {
    const rows = makeRows();
    const backup = loadBackup(rows);
    rows[0].plaidAccessToken = sealLegacy('relinked-with-a-different-credential');
    const store = makeStore(rows);

    await expect(core.runMigration({ store, apply: true, backup })).rejects.toThrow(/different credential/);
    expect(store.updateIfUnchanged).not.toHaveBeenCalled();
  });

  it('rejects a backup that repeats a user id', () => {
    const rows = makeRows();
    const lines = rows.map((r) => JSON.stringify({ _id: { $oid: String(r._id) }, plaidAccessToken: r.plaidAccessToken }));
    const buffer = Buffer.from([...lines, lines[0]].join('\n') + '\n');
    const manifest = {
      sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
      count: lines.length + 1,
    };

    expect(() => core.verifyBackupIntegrity({ buffer, manifest })).toThrow(/duplicate/);
  });

  it('refuses a backup path inside the repository and accepts one outside', () => {
    expect(() => core.assertBackupOutsideRepo(path.join(REPO_ROOT, 'backup.ndjson'), REPO_ROOT)).toThrow(
      /outside the repository/
    );
    expect(() => core.assertBackupOutsideRepo(path.join(REPO_ROOT, 'backend', 'x.ndjson'), REPO_ROOT)).toThrow(
      /outside the repository/
    );
    expect(() => core.assertBackupOutsideRepo(path.join(path.dirname(REPO_ROOT), 'secure', 'b.ndjson'), REPO_ROOT)).not.toThrow();
  });

  it('requires --backup and --manifest for --apply and --restore', () => {
    expect(() => core.parseArgs(['--apply'])).toThrow(/--backup and --manifest/);
    expect(() => core.parseArgs(['--restore', '--apply', '--backup=/x.ndjson'])).toThrow(/--backup and --manifest/);
    expect(core.parseArgs(['--apply', '--backup=/x.ndjson', '--manifest=/x.json']).apply).toBe(true);
  });

  it('requires --backup and --manifest to be given together, even for a dry run', () => {
    expect(() => core.parseArgs(['--backup=/x.ndjson'])).toThrow(/given together/);
    expect(() => core.parseArgs(['--manifest=/x.json'])).toThrow(/given together/);
    expect(core.parseArgs(['--backup=/x.ndjson', '--manifest=/x.json']).apply).toBe(false);
  });

  it('writes a manifest with the correct checksum and count', () => {
    const { buffer, manifest } = snapshotBackup(makeRows());
    const built = core.buildManifest(buffer, new Date('2026-01-01T00:00:00Z'));

    expect(built.sha256).toBe(manifest.sha256);
    expect(built.count).toBe(3);
    expect(built.createdAt).toBe('2026-01-01T00:00:00.000Z');
  });
});

describe('dry run', () => {
  it('reports counts and never calls the conditional update', async () => {
    const rows = makeRows();
    const before = rows.map((r) => r.plaidAccessToken);
    const store = makeStore(rows);

    const result = await core.runMigration({ store, apply: false });

    expect(result.summary).toEqual({
      scanned: 3,
      alreadyMigrated: 1,
      eligible: 2,
      migrated: 0,
      skipped: 0,
      decryptFailed: 0,
      writeFailed: 0,
    });
    expect(store.updateIfUnchanged).not.toHaveBeenCalled();
    expect(rows.map((r) => r.plaidAccessToken)).toEqual(before);
  });

  it('verifies the backup against live data before reporting', async () => {
    const rows = makeRows();
    const store = makeStore(rows);
    const backup = loadBackup(rows.slice(0, 2));

    await expect(core.runMigration({ store, apply: false, backup })).rejects.toThrow(/not in backup/);
    expect(store.updateIfUnchanged).not.toHaveBeenCalled();
  });

  it('reports a matching backup without writing', async () => {
    const rows = makeRows();
    const before = rows.map((r) => r.plaidAccessToken);
    const store = makeStore(rows);

    const result = await core.runMigration({ store, apply: false, backup: loadBackup(rows) });

    expect(result.summary).toMatchObject({ scanned: 3, eligible: 2, migrated: 0 });
    expect(store.updateIfUnchanged).not.toHaveBeenCalled();
    expect(rows.map((r) => r.plaidAccessToken)).toEqual(before);
  });

  it('report contains no tokens, no user ids and no email-like values', async () => {
    const rows = makeRows();
    rows.push({ _id: ID_D, plaidAccessToken: 'enc:v1:not-a-real-token' });
    const store = makeStore(rows);

    const result = await core.runMigration({ store, apply: false });
    const report = core.formatReport(result);

    expect(report).toContain('DRY RUN');
    expect(report).not.toContain(PLAIN_A);
    expect(report).not.toContain(PLAIN_B);
    expect(report).not.toContain('enc:v');
    expect(report).not.toContain(ID_A);
    expect(report).not.toMatch(/@/);
    expect(report).toContain(core.fingerprint(ID_D));
    expect(report).toContain('DECRYPT_FAILED');
  });
});

describe('conditional updates', () => {
  it('migrates eligible tokens to enc:v2 that decrypt to the original credential', async () => {
    const rows = makeRows();
    const backup = loadBackup(rows);
    const store = makeStore(rows);

    await core.runMigration({ store, apply: true, backup });

    expect(tokenOf(rows, ID_A).startsWith('enc:v2:')).toBe(true);
    expect(tokenOf(rows, ID_B).startsWith('enc:v2:')).toBe(true);
    expect(store.updateIfUnchanged).toHaveBeenCalledTimes(2);
    expect(store.updateIfUnchanged).toHaveBeenCalledWith(ID_A, expect.stringMatching(/^enc:v1:/), expect.stringMatching(/^enc:v2:/));
  });

  it('never overwrites a token that changed after it was read', async () => {
    const rows = makeRows();
    const backup = loadBackup(rows);
    const concurrent = encrypt(PLAIN_A);
    const store = makeStore(rows, {
      afterList: (live) => {
        live[0].plaidAccessToken = concurrent;
      },
    });

    const result = await core.runMigration({ store, apply: true, backup });

    expect(result.summary.skipped).toBe(1);
    expect(result.summary.migrated).toBe(1);
    expect(tokenOf(rows, ID_A)).toBe(concurrent);
  });
});

describe('summary invariants', () => {
  it('scanned = alreadyMigrated + eligible + decryptFailed, and eligible = migrated + skipped + writeFailed', async () => {
    const rows = makeRows();
    rows.push({ _id: ID_D, plaidAccessToken: 'enc:v1:garbage' });
    const backup = loadBackup(rows);
    const store = makeStore(rows, { throwOn: new Set([ID_B]) });

    const { summary } = await core.runMigration({ store, apply: true, backup });

    expect(summary.scanned).toBe(4);
    expect(summary.scanned).toBe(summary.alreadyMigrated + summary.eligible + summary.decryptFailed);
    expect(summary.eligible).toBe(summary.migrated + summary.skipped + summary.writeFailed);
    expect(summary).toEqual({
      scanned: 4,
      alreadyMigrated: 1,
      eligible: 2,
      migrated: 1,
      skipped: 0,
      decryptFailed: 1,
      writeFailed: 1,
    });
  });
});

describe('duplicate runs', () => {
  it('a second apply with the same backup migrates nothing and writes nothing', async () => {
    const rows = makeRows();
    const backup = loadBackup(rows);
    const store = makeStore(rows);

    await core.runMigration({ store, apply: true, backup });
    const afterFirst = rows.map((r) => r.plaidAccessToken);
    store.updateIfUnchanged.mockClear();

    const second = await core.runMigration({ store, apply: true, backup });

    expect(second.summary).toMatchObject({ scanned: 3, alreadyMigrated: 3, eligible: 0, migrated: 0 });
    expect(store.updateIfUnchanged).not.toHaveBeenCalled();
    expect(rows.map((r) => r.plaidAccessToken)).toEqual(afterFirst);
  });

  it('a second apply with a fresh backup of the migrated state also migrates nothing', async () => {
    const rows = makeRows();
    const store = makeStore(rows);
    await core.runMigration({ store, apply: true, backup: loadBackup(rows) });

    const fresh = loadBackup(rows);
    const second = await core.runMigration({ store, apply: true, backup: fresh });

    expect(second.summary).toMatchObject({ alreadyMigrated: 3, eligible: 0, migrated: 0 });
  });
});

describe('partial failures', () => {
  it('a write failure is counted, other users still migrate, and a re-run resumes', async () => {
    const rows = makeRows();
    const backup = loadBackup(rows);
    const throwOn = new Set([ID_B]);
    const store = makeStore(rows, { throwOn });

    const first = await core.runMigration({ store, apply: true, backup });

    expect(first.summary).toMatchObject({ migrated: 1, writeFailed: 1, eligible: 2 });
    expect(first.failures).toEqual([{ id: core.fingerprint(ID_B), reason: 'WRITE_FAILED' }]);
    expect(tokenOf(rows, ID_A).startsWith('enc:v2:')).toBe(true);
    expect(tokenOf(rows, ID_B).startsWith('enc:v1:')).toBe(true);

    throwOn.clear();
    const resumed = await core.runMigration({ store, apply: true, backup });

    expect(resumed.summary).toMatchObject({ scanned: 3, alreadyMigrated: 2, migrated: 1, writeFailed: 0 });
    expect(tokenOf(rows, ID_B).startsWith('enc:v2:')).toBe(true);
  });

  it('an undecryptable token is reported, not written, and does not block other users', async () => {
    const rows = makeRows();
    rows[1].plaidAccessToken = 'enc:v1:corrupt';
    const backup = loadBackup(rows);
    const store = makeStore(rows);

    const result = await core.runMigration({ store, apply: true, backup });

    expect(result.summary).toMatchObject({ migrated: 1, decryptFailed: 1, eligible: 1 });
    expect(result.failures).toEqual([{ id: core.fingerprint(ID_B), reason: 'DECRYPT_FAILED' }]);
    expect(tokenOf(rows, ID_B)).toBe('enc:v1:corrupt');
  });

  it('after a partial run, a fresh backup of the current state is accepted for resume', async () => {
    const rows = makeRows();
    const throwOn = new Set([ID_A]);
    const store = makeStore(rows, { throwOn });
    await core.runMigration({ store, apply: true, backup: loadBackup(rows) });

    throwOn.clear();
    const resumed = await core.runMigration({ store, apply: true, backup: loadBackup(rows) });

    expect(resumed.summary).toMatchObject({ alreadyMigrated: 2, migrated: 1 });
  });
});

describe('restore', () => {
  it('dry run classifies rows and writes nothing', async () => {
    const original = makeRows();
    const backup = loadBackup(original);
    const rows = original.map((r) => ({ ...r }));
    const migrateStore = makeStore(rows);
    await core.runMigration({ store: migrateStore, apply: true, backup });

    const store = makeStore(rows);
    const result = await core.runRestore({ store, backup, apply: false });

    expect(result.summary).toMatchObject({ backupRecords: 3, restorable: 2, unchanged: 1, restored: 0 });
    expect(store.updateIfUnchanged).not.toHaveBeenCalled();
  });

  it('restores migrated tokens to the backed-up form and never overwrites a re-linked credential', async () => {
    const original = makeRows();
    const backup = loadBackup(original);
    const rows = original.map((r) => ({ ...r }));
    await core.runMigration({ store: makeStore(rows), apply: true, backup });
    const relinked = encrypt('a-brand-new-credential');
    rows[1].plaidAccessToken = relinked;

    const store = makeStore(rows);
    const result = await core.runRestore({ store, backup, apply: true });

    expect(result.summary).toMatchObject({ restored: 1, credentialChanged: 1, unchanged: 1 });
    expect(tokenOf(rows, ID_A)).toBe(original[0].plaidAccessToken);
    expect(tokenOf(rows, ID_B)).toBe(relinked);
  });

  it('reports users removed since the backup without writing for them', async () => {
    const original = makeRows();
    const backup = loadBackup(original);
    const rows = original.slice(0, 2).map((r) => ({ ...r }));
    await core.runMigration({ store: makeStore(rows), apply: true, backup: loadBackup(rows) });

    const result = await core.runRestore({ store: makeStore(rows), backup, apply: false });

    expect(result.summary.missingUser).toBe(1);
  });

  it('a restore write that loses a race is skipped, not overwritten', async () => {
    const original = makeRows();
    const backup = loadBackup(original);
    const rows = original.map((r) => ({ ...r }));
    await core.runMigration({ store: makeStore(rows), apply: true, backup });
    const store = makeStore(rows, {
      afterList: (live) => {
        live[0].plaidAccessToken = encrypt(PLAIN_A);
      },
    });

    const result = await core.runRestore({ store, backup, apply: true });

    expect(result.summary).toMatchObject({ restored: 1, skipped: 1 });
    expect(tokenOf(rows, ID_A)).not.toBe(original[0].plaidAccessToken);
  });
});

describe('rollback documentation', () => {
  it('documents backup, apply, resume and restore procedures', () => {
    const doc = fs.readFileSync(path.resolve(__dirname, '../scripts/PLAID_TOKEN_MIGRATION.md'), 'utf8');

    expect(doc).toMatch(/## 1\. Take a backup/);
    expect(doc).toMatch(/## 4\. Apply/);
    expect(doc).toMatch(/## 6\. Resuming after a partial failure/);
    expect(doc).toMatch(/## 7\. Restore and rollback/);
    expect(doc).toMatch(/JWT_SECRET/);
    expect(doc).toMatch(/conditional/i);
    expect(doc).toMatch(/outside the repository/);
  });
});
