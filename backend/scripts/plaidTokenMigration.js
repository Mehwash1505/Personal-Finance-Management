const crypto = require('crypto');
const path = require('path');
const { decrypt, migrateToCurrent } = require('../utils/encryption.js');

const CURRENT_PREFIX = 'enc:v2:';

class MigrationError extends Error {}

const sha256 = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');

const normalizeId = (raw) => String(raw && typeof raw === 'object' && raw.$oid ? raw.$oid : raw);

const fingerprint = (id) => sha256(Buffer.from(normalizeId(id))).slice(0, 12);

const parseArgs = (argv) => {
  const args = { apply: false, restore: false, writeManifest: false, backupPath: null, manifestPath: null };

  for (const arg of argv) {
    if (arg === '--apply') args.apply = true;
    else if (arg === '--restore') args.restore = true;
    else if (arg === '--write-manifest') args.writeManifest = true;
    else if (arg.startsWith('--backup=')) args.backupPath = arg.slice('--backup='.length);
    else if (arg.startsWith('--manifest=')) args.manifestPath = arg.slice('--manifest='.length);
    else throw new MigrationError(`Unknown argument: ${arg.split('=')[0]}`);
  }

  if (args.writeManifest) {
    if (!args.backupPath) throw new MigrationError('--write-manifest requires --backup');
    return args;
  }

  if ((args.backupPath || args.manifestPath) && !(args.backupPath && args.manifestPath)) {
    throw new MigrationError('--backup and --manifest must be given together');
  }

  if ((args.apply || args.restore) && !args.backupPath) {
    throw new MigrationError('--apply and --restore require a verified backup: --backup and --manifest');
  }

  return args;
};

const assertBackupOutsideRepo = (backupPath, repoRoot) => {
  const relative = path.relative(path.resolve(repoRoot), path.resolve(backupPath));
  const insideRepo = relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));

  if (insideRepo) {
    throw new MigrationError('Backup must be stored outside the repository');
  }
};

const parseBackup = (buffer) => {
  const records = new Map();
  let lineCount = 0;

  for (const line of buffer.toString('utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    lineCount++;

    let doc;
    try {
      doc = JSON.parse(line);
    } catch {
      throw new MigrationError('Backup contains a line that is not valid JSON');
    }

    if (!doc || typeof doc.plaidAccessToken !== 'string' || !doc.plaidAccessToken) {
      throw new MigrationError('Backup contains a record without a Plaid token');
    }

    const id = normalizeId(doc._id);
    if (records.has(id)) throw new MigrationError('Backup contains duplicate user ids');

    records.set(id, doc.plaidAccessToken);
  }

  return { records, lineCount };
};

const buildManifest = (buffer, createdAt = new Date()) => ({
  sha256: sha256(buffer),
  count: parseBackup(buffer).lineCount,
  createdAt: createdAt.toISOString(),
});

const verifyBackupIntegrity = ({ buffer, manifest }) => {
  if (!manifest || typeof manifest.sha256 !== 'string' || !Number.isInteger(manifest.count)) {
    throw new MigrationError('Backup manifest must contain sha256 and count');
  }

  if (sha256(buffer) !== manifest.sha256) {
    throw new MigrationError('Backup checksum does not match its manifest');
  }

  const { records, lineCount } = parseBackup(buffer);

  if (lineCount !== manifest.count) {
    throw new MigrationError('Backup record count does not match its manifest');
  }

  return records;
};

const sameCredential = (a, b) => {
  if (a === b) return true;

  try {
    return decrypt(a) === decrypt(b);
  } catch {
    return false;
  }
};

// A live token may differ from the backup only by being re-sealed under ENCRYPTION_KEY.
const verifyBackupMatchesLive = (backup, liveRecords) => {
  const live = new Map(liveRecords.map((r) => [normalizeId(r._id), r.plaidAccessToken]));
  let missing = 0;
  let changed = 0;
  let unexpected = 0;

  for (const [id, token] of live) {
    if (!backup.has(id)) {
      missing++;
    } else if (!sameCredential(backup.get(id), token)) {
      changed++;
    }
  }

  for (const id of backup.keys()) {
    if (!live.has(id)) unexpected++;
  }

  if (missing || changed || unexpected) {
    throw new MigrationError(
      `Backup does not match the live database: ${missing} users not in backup, ` +
        `${changed} with a different credential, ${unexpected} only in backup. Take a fresh backup.`
    );
  }
};

const classify = (token) => {
  if (token.startsWith(CURRENT_PREFIX)) return { status: 'alreadyMigrated' };

  try {
    return { status: 'eligible', next: migrateToCurrent(token) };
  } catch {
    return { status: 'decryptFailed' };
  }
};

const runMigration = async ({ store, apply, backup = null }) => {
  const rows = await store.listTokenHolders();

  if (apply && !backup) throw new MigrationError('--apply requires a verified backup');
  if (backup) verifyBackupMatchesLive(backup, rows);

  const summary = {
    scanned: rows.length,
    alreadyMigrated: 0,
    eligible: 0,
    migrated: 0,
    skipped: 0,
    decryptFailed: 0,
    writeFailed: 0,
  };
  const failures = [];
  const plan = [];

  for (const row of rows) {
    const id = normalizeId(row._id);
    const result = classify(row.plaidAccessToken);

    if (result.status === 'alreadyMigrated') {
      summary.alreadyMigrated++;
    } else if (result.status === 'decryptFailed') {
      summary.decryptFailed++;
      failures.push({ id: fingerprint(id), reason: 'DECRYPT_FAILED' });
    } else {
      summary.eligible++;
      plan.push({ id, expected: row.plaidAccessToken, next: result.next });
    }
  }

  if (apply) {
    for (const item of plan) {
      try {
        if (await store.updateIfUnchanged(item.id, item.expected, item.next)) {
          summary.migrated++;
        } else {
          summary.skipped++;
        }
      } catch {
        summary.writeFailed++;
        failures.push({ id: fingerprint(item.id), reason: 'WRITE_FAILED' });
      }
    }
  }

  return { applied: apply, summary, failures };
};

const runRestore = async ({ store, backup, apply }) => {
  const rows = await store.listTokenHolders();
  const live = new Map(rows.map((r) => [normalizeId(r._id), r.plaidAccessToken]));

  const summary = {
    backupRecords: backup.size,
    restorable: 0,
    unchanged: 0,
    missingUser: 0,
    credentialChanged: 0,
    decryptFailed: 0,
    restored: 0,
    skipped: 0,
    writeFailed: 0,
  };
  const failures = [];
  const plan = [];

  for (const [id, backupToken] of backup) {
    if (!live.has(id)) {
      summary.missingUser++;
      continue;
    }

    const current = live.get(id);
    if (current === backupToken) {
      summary.unchanged++;
      continue;
    }

    let same;
    try {
      same = decrypt(current) === decrypt(backupToken);
    } catch {
      summary.decryptFailed++;
      failures.push({ id: fingerprint(id), reason: 'DECRYPT_FAILED' });
      continue;
    }

    if (!same) {
      summary.credentialChanged++;
      continue;
    }

    summary.restorable++;
    plan.push({ id, expected: current, next: backupToken });
  }

  if (apply) {
    for (const item of plan) {
      try {
        if (await store.updateIfUnchanged(item.id, item.expected, item.next)) {
          summary.restored++;
        } else {
          summary.skipped++;
        }
      } catch {
        summary.writeFailed++;
        failures.push({ id: fingerprint(item.id), reason: 'WRITE_FAILED' });
      }
    }
  }

  return { applied: apply, restore: true, summary, failures };
};

const formatReport = ({ applied, restore = false, summary, failures }) => {
  const title = restore ? 'Plaid token restore' : 'Plaid token migration';
  const mode = applied ? 'APPLIED' : 'DRY RUN (no writes performed)';
  const lines = [`${title}: ${mode}`];

  if (restore) {
    lines.push(
      `  Backup records:                ${summary.backupRecords}`,
      `  Restorable (same credential):  ${summary.restorable}`,
      `  Already identical to backup:   ${summary.unchanged}`,
      `  Not restorable:                user removed ${summary.missingUser}, credential changed ${summary.credentialChanged}, undecryptable ${summary.decryptFailed}`,
      `  Restored:                      ${summary.restored}`,
      `  Skipped (changed during run):  ${summary.skipped}`,
      `  Write failures:                ${summary.writeFailed}`
    );
  } else {
    lines.push(
      `  Users scanned:                 ${summary.scanned}`,
      `  Already migrated:              ${summary.alreadyMigrated}`,
      `  Eligible:                      ${summary.eligible}`,
      `  Migrated:                      ${summary.migrated}`,
      `  Skipped (changed during run):  ${summary.skipped}`,
      `  Failed:                        ${summary.decryptFailed + summary.writeFailed} (decrypt ${summary.decryptFailed}, write ${summary.writeFailed})`
    );
  }

  if (failures.length > 0) {
    lines.push(`  Failed entries (hash prefix, not user ID): ${failures.map((f) => `${f.id}:${f.reason}`).join(', ')}`);
  }

  lines.push(
    applied
      ? 'Re-run with the same backup to resume. Migrated tokens are skipped.'
      : 'Re-run with --apply --backup=<file> --manifest=<file> to write changes.'
  );

  return lines.join('\n');
};

module.exports = {
  MigrationError,
  parseArgs,
  assertBackupOutsideRepo,
  buildManifest,
  verifyBackupIntegrity,
  verifyBackupMatchesLive,
  runMigration,
  runRestore,
  formatReport,
  fingerprint,
  normalizeId,
};
