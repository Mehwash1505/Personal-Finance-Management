# Plaid token migration: backup, apply, restore

`migratePlaidTokens.js` re-seals stored Plaid access tokens from the legacy format (`enc:v1:`, keyed by `JWT_SECRET`) to the current format (`enc:v2:`, keyed by `ENCRYPTION_KEY`). Plaintext legacy values are also re-sealed.

The script is dry-run by default. It writes only with `--apply`, and only after the backup has been verified against the live data.

Treat every backup file as a secret. It contains Plaid access tokens (encrypted or legacy-encrypted), and the decryption keys are needed to read them. Never store it in the repository, in shared drives, or in chat or ticket attachments.

## Prerequisites

- `JWT_SECRET` and `ENCRYPTION_KEY` are both set for the environment being migrated. `ENCRYPTION_KEY` must differ from `JWT_SECRET`.
- Run the migration while the current `JWT_SECRET` is still in use. Legacy tokens cannot be decrypted without it.
- Do not rotate `ENCRYPTION_KEY` after a migration without re-running the migration on the new key.
- Use the MongoDB connection string for the target environment. Do not run any command in this document against production without a separate sign-off.

## 1. Take a backup

Export only the fields the script needs, and only users with a token:

```
mongoexport --uri "<MONGO_URI>" --collection users \
  --query '{"plaidAccessToken":{"$nin":[null,""]}}' \
  --fields _id,plaidAccessToken \
  --out "<SECURE_BACKUP_DIR>/plaid-tokens-<YYYYMMDD-HHMM>.ndjson"
```

Notes:

- Use `--fields` so that password hashes and personal data are not exported. The script ignores extra fields, but a larger export is a larger exposure.
- The output is newline-delimited JSON, one user per line. `_id` appears in extended form (`{"$oid": ...}`), which the script accepts.
- `<SECURE_BACKUP_DIR>` must be outside the repository. The script refuses backup paths inside the repository.
- Restrict file permissions to the operator account.

## 2. Write the manifest

The manifest records the checksum and record count of the backup. It is written before any verification.

```
node scripts/migratePlaidTokens.js --write-manifest --backup="<SECURE_BACKUP_DIR>/plaid-tokens-<YYYYMMDD-HHMM>.ndjson"
```

This creates `<backup>.manifest.json` next to the backup. It fails if the manifest already exists, so an old manifest is never overwritten.

## 3. Dry run (report only)

```
node scripts/migratePlaidTokens.js --backup="<backup>" --manifest="<backup>.manifest.json"
```

The dry run connects to the database, reads users with tokens, and prints counts. It performs no writes. The report contains no tokens, no emails and no user IDs. Failed entries are shown as a 12-character hash prefix.

Check that:

- `Users scanned` matches the number of records in the backup.
- `Failed` is 0, or every failure is understood.

If the dry run reports that the backup does not match the live database, stop and take a fresh backup.

## 4. Apply

```
node scripts/migratePlaidTokens.js --apply --backup="<backup>" --manifest="<backup>.manifest.json"
```

Before the first write, the script:

1. Verifies the backup checksum and record count against the manifest.
2. Verifies that every live user is in the backup, and that each live token is either byte-identical to the backup or decrypts to the same credential (an already re-sealed token).

If either check fails, nothing is written.

Each write is a conditional update: it applies only if the stored token still equals the value that was read. If the token changed after it was read (for example, the user re-linked their bank), the update is skipped and the newer value is kept. The summary reports these as `Skipped`.

## 5. Summary fields

| Field | Meaning |
|---|---|
| Users scanned | Users with a non-empty Plaid token at scan time |
| Already migrated | Token already in `enc:v2` |
| Eligible | Legacy or plaintext token that will be (or was) re-sealed |
| Migrated | Written by this run |
| Skipped | Token changed after it was read. Left alone. |
| Failed | Decrypt failures plus write errors |

`Scanned = Already migrated + Eligible + decrypt failures`, and `Eligible = Migrated + Skipped + write failures`.

## 6. Resuming after a partial failure

The migration is idempotent. Re-running with the same backup:

- skips tokens already in `enc:v2`,
- retries eligible tokens that were not written (for example after a network error),
- leaves tokens that changed in the meantime alone.

If the backup no longer matches the live data (new users linked, or tokens changed), the script refuses to apply. Take a fresh backup, write a new manifest, and run the dry run again.

Undecryptable tokens are reported as `DECRYPT_FAILED` and are not written. They need investigation (for example, a token sealed under a key that is no longer available). A fresh backup will contain the same undecryptable token and report the same failure.

The process exits with code 1 when any decrypt or write failure occurred.

## 7. Restore and rollback

### When to roll back

Normally you do not need to roll back. Legacy `enc:v1` tokens are still readable by the current code while `JWT_SECRET` is unchanged, and new links are written as `enc:v2`.

Restore only when:

- the migrated values are wrong, or
- `ENCRYPTION_KEY` has been lost or replaced and the migrated tokens cannot be decrypted.

Never restore while `JWT_SECRET` has changed since the backup was taken. Restored `enc:v1` tokens can then no longer be decrypted.

### Restore procedure

1. Confirm the backup is intact (`--write-manifest` verifies this, and the restore run verifies the manifest again).
2. Run the restore dry run:

   ```
   node scripts/migratePlaidTokens.js --restore --backup="<backup>" --manifest="<backup>.manifest.json"
   ```

3. Review the report. `Restorable` counts only users whose current token decrypts to the same credential as the backup. Users whose credential changed since the backup (for example, re-linked) are never overwritten. Users removed since the backup are reported as `user removed`.
4. Apply only after the dry-run report is reviewed:

   ```
   node scripts/migratePlaidTokens.js --restore --apply --backup="<backup>" --manifest="<backup>.manifest.json"
   ```

Each restore write is conditional on the current token value, so a concurrent change is skipped, not overwritten.

### After a restore

- Confirm that a sample of linked accounts can still sync.
- Keep the backup until the migration has been verified in production.
- Record the restore in the incident log, including the backup file name and the counts from the report.

## Things not to do

- Do not run `--apply` without a manifest, and do not hand-edit the manifest.
- Do not reuse a backup across different databases.
- Do not run the migration in a shell with `JWT_SECRET` already rotated.
- Do not paste the report, the backup or the environment file into tickets or chat. The report is safe to share only after review; the backup and the environment file are not.
