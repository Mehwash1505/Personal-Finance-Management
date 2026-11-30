// Re-seals stored Plaid access tokens under ENCRYPTION_KEY.
// Dry run by default. Writes require --apply and a backup verified against the live data.
// Usage:
//   node scripts/migratePlaidTokens.js --write-manifest --backup=<file>
//   node scripts/migratePlaidTokens.js --backup=<file> --manifest=<file>             (report only)
//   node scripts/migratePlaidTokens.js --apply --backup=<file> --manifest=<file>
//   node scripts/migratePlaidTokens.js --restore [--apply] --backup=<file> --manifest=<file>
// See PLAID_TOKEN_MIGRATION.md before running against any real database.

const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');

const core = require('./plaidTokenMigration.js');

const REPO_ROOT = path.resolve(__dirname, '../..');

const readBackup = ({ backupPath, manifestPath }) => {
  core.assertBackupOutsideRepo(backupPath, REPO_ROOT);

  const buffer = fs.readFileSync(backupPath);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  return core.verifyBackupIntegrity({ buffer, manifest });
};

const writeManifest = (backupPath) => {
  core.assertBackupOutsideRepo(backupPath, REPO_ROOT);

  const manifest = core.buildManifest(fs.readFileSync(backupPath));
  const manifestPath = `${backupPath}.manifest.json`;

  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), { flag: 'wx' });
  console.log(`Wrote ${manifestPath} (${manifest.count} records)`);
};

const userStore = (User) => ({
  listTokenHolders: () =>
    User.find({ plaidAccessToken: { $nin: [null, ''] } }).select('plaidAccessToken').lean(),

  updateIfUnchanged: async (id, expected, next) => {
    const result = await User.updateOne(
      { _id: id, plaidAccessToken: expected },
      { $set: { plaidAccessToken: next } }
    );
    return result.matchedCount === 1;
  },
});

const main = async () => {
  dotenv.config({ path: path.resolve(__dirname, '../../.env') });

  const args = core.parseArgs(process.argv.slice(2));

  if (args.writeManifest) {
    writeManifest(args.backupPath);
    return;
  }

  const { assertRequiredSecrets } = require('../config/env.js');
  assertRequiredSecrets();

  const backup = args.backupPath ? readBackup(args) : null;

  const mongoose = require('mongoose');
  const User = require('../models/User.js');

  await mongoose.connect(process.env.MONGO_URI);

  try {
    const store = userStore(User);
    const result = args.restore
      ? await core.runRestore({ store, backup, apply: args.apply })
      : await core.runMigration({ store, apply: args.apply, backup });

    console.log(core.formatReport(result));

    const { decryptFailed, writeFailed } = result.summary;
    if (decryptFailed + writeFailed > 0) process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
};

if (require.main === module) {
  main().catch((error) => {
    console.error(error instanceof core.MigrationError ? error.message : `Error: ${error.message}`);
    process.exit(1);
  });
}

module.exports = { userStore };
