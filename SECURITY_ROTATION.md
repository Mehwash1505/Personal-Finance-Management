# Secret Rotation Required

The backend `.env` file (repository root) was committed to git in earlier commits, from `6ad63ae` ("Initial project setup") through `f80a147` ("password specifications added"). Commit `96179b9` removes it from tracking. Eight commits touch `.env` in total, and the file contents in the earlier ones must be treated as exposed. The file is no longer tracked, and `.gitignore` excludes it.

`frontend/.env` was also tracked. It only holds `REACT_APP_API_URL`, which is not a secret. It is now untracked and stays on disk.

## Keys that were present in the committed `.env`

Names only. Values were not reviewed or copied into this document.

| Variable | Action |
|---|---|
| `MONGO_URI` | Rotate the MongoDB Atlas database user password, then update the value in each environment. |
| `JWT_SECRET` | Rotate, but read the ordering note below first. |
| `PLAID_SECRET` | Rotate the Plaid secret in the Plaid dashboard, then update the value. |
| `PLAID_CLIENT_ID` | Not secret on its own. Rotate only if the Plaid account is shared. |
| `EMAIL_USER`, `EMAIL_PASS`, `EMAIL_HOST`, `EMAIL_PORT` | Revoke the SMTP or app password for `EMAIL_USER` and create a new one. |

## Ordering note for `JWT_SECRET`

The Plaid token encryption key is derived from `JWT_SECRET` (`backend/utils/encryption.js`). Rotating `JWT_SECRET` on its own:

- logs out every user, and
- makes stored Plaid access tokens undecryptable, so linked users appear as "manual only".

Either accept that users must re-link Plaid after rotation, or first move encryption to a dedicated `ENCRYPTION_KEY` (Phase 0, audit item S-06). Then rotate `JWT_SECRET`.

## Git history

The secrets remain in git history. Removing them requires rewriting history (for example with `git filter-repo`) and a force push. That is a shared-state change, so it needs explicit approval. If the repository is or was public, treat the rotation above as mandatory rather than optional.

Rotating the credentials is required even after a history rewrite, because clones and forks may already hold the old values.

## New configuration

| Variable | Purpose |
|---|---|
| `ADMIN_JOB_SECRET` | Enables `GET /api/test-notifications`, which requires the header `x-admin-job-secret`. Unset means the route returns 404. |
| `AA_SIMULATION_ENABLED` | Set to `true` only in local development to use the demo Account Aggregator flow. Ignored in production and whenever Setu is configured. |
