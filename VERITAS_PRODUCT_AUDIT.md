# Veritas PFM: Product and Engineering Audit

- **Repository:** https://github.com/Mehwash1505/Personal-Finance-Management (local clone, `main` at `2874ef2`)
- **Audit date:** 2026-11-29
- **Scope:** Backend (Express 5 / Mongoose 8), frontend (React 19 / CRA 5), Plaid, Account Aggregator (AA) flow, Gemini advisor, notifications, tests, dependencies
- **Mode:** Read-only audit. No source code was changed. No production database was touched. The backend test suite was run with mocked models (`NODE_ENV=test`).

File references use `path:line` from the checked-out tree.

---

## 1. Executive Summary

Veritas has a broad feature set (manual and statement-based transactions, Plaid, a simulated AA flow, budgets, goals, bills, 2FA, an AI advisor). Most of the core CRUD works, and the backend unit tests pass (45/45). However, several areas are not production-ready:

1. **The Indian AA integration is simulated.** Balances and transactions are generated locally. The OTP is hardcoded to `123456` and is accepted even when Setu is configured. Users would see fabricated bank data in production. (`backend/controllers/aaController.js`)
2. **Plaid is hardcoded to the sandbox environment.** `PLAID_ENV` is ignored by the main controller. (`backend/controllers/plaidController.js:19`)
3. **A public, unauthenticated endpoint sends emails to all users.** `GET /api/test-notifications` runs the daily checks for every account. (`backend/server.js:180-193`)
4. **Authorization gaps.** Goal updates pass `req.body` straight into Mongoose, so a goal can be reassigned to another user. 2FA can be disabled with only a JWT (no password or TOTP). Regenerating a 2FA secret while 2FA is on locks the user out.
5. **Budget-alert emails are broken or misleading.** Plaid-linked users fail because the encrypted access token is passed to Plaid. Budgets are compared against lifetime spend and re-sent every day.
6. **Budget categories don't match transaction categories.** Budgets use Plaid codes (`FOOD_AND_DRINK`), while manual and statement transactions use `Food & Dining`. Those budgets never count the manual or statement spend.
7. **Financial metrics are inconsistent across screens.** The health score, insights, advisor, notifications, and dashboard each apply different time windows and definitions. Month boundaries are computed in three timezones.
8. **Dependency risk.** The backend has 2 critical and 6 high advisories in production dependencies (including `mongoose` and `proxy-addr`). The frontend has 3 critical and 39 high, mostly from the CRA toolchain.
9. **Repository hygiene.** 1,836 `node_modules` files are committed despite `.gitignore`, and `frontend/.env` is tracked.
10. **Missing functionality.** No password reset, no account deletion or data export (relevant under India's DPDP Act), no goal or bill edit/delete, no bill paid state, no transfer detection.

**Priority order:** fix the security items (Phase 0), then the financial correctness items (Phase 1), then replace the simulated AA path with a real integration before launch.

---

## 2. Architecture Snapshot

| Layer | Technology | Notes |
|---|---|---|
| API | Express 5.1, `server.js` | Single file mounts 8 route groups; CORS allow-list; in-memory rate limiter |
| Data | MongoDB via Mongoose 8 | Models: `User` (embeds budgets, linked AA accounts, 2FA), `Transaction`, `Goal`, `Bill` |
| Auth | JWT (30d), bcryptjs, speakeasy TOTP | Bearer token stored in `localStorage` on the client |
| Bank data | Plaid (`plaid` 39), simulated AA (Setu optional) | Plaid transactions are fetched live on each request; never persisted |
| AI | `@google/genai`, rule-based fallback | Profile JSON (balances, bills, goals) sent to Gemini |
| Jobs | node-cron, daily 09:00 Asia/Kolkata | Bill reminders and budget alerts by email (nodemailer) |
| Frontend | React 19, CRA (`react-scripts` 5), Tailwind, Recharts, framer-motion | Routes in `frontend/src/App.js`; pages in `src/pages/` |
| Tests | Jest + supertest (backend); CRA default (frontend) | Backend tests mock models; see section 8 |

Data model notes:
- Transaction `amount` is stored as a positive number with a `type` of `income` or `expense`. Plaid amounts are mapped (`amount < 0` becomes income). This is correct and consistent.
- Transaction `source` values are `manual | statement | aa | plaid`, but the Plaid value is never stored. Plaid rows are fetched live.
- Budgets are embedded in the `User` document with no period (monthly/annual) field.

---

## 3. Feature Status

| Feature | Status | Summary |
|---|---|---|
| Register / login | Implemented | No password policy at registration; no email format check; no reset flow |
| Profile, currency, notification prefs | Implemented | Currency is stored (INR/USD) but display is INR everywhere |
| Change password | Implemented | Does not invalidate existing JWTs |
| 2FA (TOTP) setup, verify, login | Implemented, flawed | Disable and regenerate have no re-auth or guard; no replay protection |
| Manual transactions (CRUD, filter, paginate, sort) | Implemented | Create endpoint skips `type` and sign validation that update enforces |
| Statement CSV import (dry run, dedupe) | Implemented | Heuristic parser; dedupe drops legitimate identical rows |
| CSV / printable PDF export | Implemented | CSV has no formula-injection protection |
| Plaid link, exchange, accounts, transactions | Implemented, sandbox only | One Plaid item per user (overwritten on relink); no unlink |
| Plaid net worth, investments | Implemented | Investments page can crash on unknown security IDs |
| Account Aggregator (India) | **Simulated** | Synthetic transactions and balances; demo OTP; Setu only creates a consent |
| Dashboard KPIs, charts, recent list | Implemented | Mixed period semantics (see section 5); full-page spinner on each refresh |
| Budgets | Implemented, broken matching | Category taxonomy mismatch; all-time vs monthly comparisons elsewhere |
| Financial health score | Implemented, inconsistent | Credit points awarded without credit accounts; budgets scored on all-time data |
| Insights and recurring detection | Implemented | Monthly window in UTC; generally sound |
| AI advisor | Implemented | Gemini with 10 s timeout and fallback; rule-based engine works without a key |
| Bill reminders and budget alerts (email) | Implemented, buggy | See section 4 |
| Goals | Partial | Create and "add funds" only; no edit, delete, or deadline input in UI |
| Bills | Partial | Create and list only; no edit, delete, paid state; `isRecurring` unused |
| Investments | Partial | Read-only holdings table |
| Forgot password, account deletion, data export | **Missing** | |
| Transfer detection, refunds | **Missing** | Own-account transfers counted as income and expense |

---

## 4. Bugs and Incomplete Functionality

Severity: **C** critical, **H** high, **M** medium, **L** low.

| ID | Sev | Location | Finding |
|---|---|---|---|
| B-01 | C | `backend/controllers/aaController.js:7,226`; `:39-64`; `:103-144` | AA is simulated. OTP `123456` is always accepted. With Setu configured, only the consent request is real; transactions and balances are still generated from a fixed template (`SANDBOX_FEED`, `SUPPORTED_BANKS.openingBalance`). |
| B-02 | C | `backend/controllers/plaidController.js:18-26` | Plaid client hardcoded to `PlaidEnvironments.sandbox`. Production linking is impossible without a code change. |
| B-03 | H | `backend/services/notificationService.js:8-18,24-28` | Budget alerts pass `user.plaidAccessToken` directly to Plaid, but the stored value is encrypted (`plaidController.js:245`). Calls fail; the error is swallowed by `runChecks`, so budget alerts silently stop for Plaid users. The same file reads `PLAID_ENV` while the controller ignores it. |
| B-04 | H | `backend/services/notificationService.js:30-31,70-72` | Budget alerts sum all-time expenses (no date filter) against a monthly-style limit, so alerts fire permanently once a budget is exceeded. |
| B-05 | M | `backend/services/notificationService.js:74-75` | No de-duplication. A user at ≥90% gets the same budget email every day at 09:00. The comment mentions "advanced logic" that does not exist. |
| B-06 | M | `backend/services/notificationService.js:60-61,80-81` | Emails use `$` for amounts (INR app). User and bill names are interpolated into HTML without escaping. |
| B-07 | H | `frontend/src/components/BudgetForm.js:31-37` vs `frontend/src/utils/transactions.js:1-12` vs `backend/utils/statementParser.js:23-33` | Budget dropdown offers Plaid codes (`FOOD_AND_DRINK`, `TRANSPORTATION`, `GENERAL_MERCHANDISE`…). Manual transactions use `Food & Dining`, `Shopping`, `Housing`… Statement import uses a third list. Manual and statement spend never match Plaid-keyed budgets. |
| B-08 | H | `backend/server.js:180-193` | `GET /api/test-notifications` has no auth and no rate limit. Any caller can trigger budget and bill emails for every user. |
| B-09 | H | `backend/controllers/goalController.js:33` | `findByIdAndUpdate(id, req.body)` is mass assignment. A user can set `user` to another user's ID (moves the goal) or write arbitrary `currentAmount`. |
| B-10 | M | `backend/controllers/goalController.js:6-35`; `billController.js:7-26` | No try/catch in `getGoals`, `createGoal`, `updateGoal`, `getBills`, `addBill`. Missing goal returns a TypeError (`goal.user` on null) and a generic 500 rather than 404. No input validation (negative targets, empty names rely on Mongoose). |
| B-11 | M | `frontend/src/pages/GoalsPage.js:14-15,82-86` | "Add funds" computes the new total from the stale prop (`goal.currentAmount + x`). Two quick adds or two tabs overwrite each other. Backend should use `$inc`. |
| B-12 | M | `frontend/src/pages/GoalsPage.js:101-112` | Deadline is supported by the API and shown in cards, but the create form has no deadline input. No edit or delete UI for goals. |
| B-13 | M | `frontend/src/pages/BillsPage.js:77-85` | Bills are never marked paid, never filtered by date (past bills stay under "Upcoming"), and cannot be edited or deleted. `isRecurring` is accepted by the API but never used or shown. |
| B-14 | M | `frontend/src/pages/InvestmentsPage.js:48-56` | `data.securities.find(...)` returns undefined for unknown IDs, then `security.name` throws and the page crashes. Values are shown with `$`. |
| B-15 | M | `frontend/src/pages/DashboardPage.js:58-59,156-158` | `fetchData` sets `isLoading` to true on every refresh, which unmounts the whole dashboard and shows a full-page spinner after each add or budget change. |
| B-16 | M | `frontend/src/pages/DashboardPage.js:72-75` vs `backend/controllers/plaidController.js:291-293` | The dashboard's Plaid list calls `/plaid/transactions`, which returns one raw page (`has_more` ignored). Summaries use the paginated loop (`:103-118`). The same account shows different transaction sets on different widgets. |
| B-17 | M | `backend/controllers/plaidController.js:103-118` | Plaid transactions are re-synced from scratch on every request with no cursor persisted. Each dashboard load can make up to 20 Plaid calls per service (summary, monthly, health, insights, advisor). Rate-limit and latency risk. |
| B-18 | M | `backend/controllers/plaidController.js:244-247` | Linking a second bank overwrites `plaidAccessToken` and `plaidItemId`. The first bank is orphaned and not revoked. No unlink endpoint exists. |
| B-19 | M | `backend/controllers/transactionController.js:152-170` | Manual create does not validate `type` (any string accepted, so the transaction silently drops from every total) or sign of `amount`. Update endpoint does validate these. |
| B-20 | M | `backend/controllers/budgetController.js:19-42` | `setBudget` does not validate `limit` (negative, non-numeric → 500). Matching is case-sensitive, so `Food` and `food` create two budgets. `!limit` rejects a valid zero. |
| B-21 | M | `backend/services/transactionImportService.js:16-20` | Duplicate detection also deduplicates identical rows inside the same file. Two genuine same-day, same-amount, same-narration payments are dropped. `txnHash` index is not unique, so concurrent imports can still insert duplicates. |
| B-22 | M | `frontend/src/components/BudgetForm.js:11-21` | Reads `localStorage` outside the `try`, so a missing user throws. On failure it logs silently with no user feedback. |
| B-23 | M | `backend/controllers/userController.js:183-209` | `generate2FASecret` overwrites the secret even when `isTwoFactorEnabled` is true. The user's authenticator no longer matches and login is locked (the new secret is never verified). |
| B-24 | L | `frontend/src/App.test.js` | CRA template test expects "learn react" text, which does not exist in the app. It will fail. |
| B-25 | L | `frontend/src/config/api.js:5` vs `backend/server.js:135` | Frontend defaults to `localhost:5001`; backend defaults to port `5000`. Works only when `REACT_APP_API_URL` is set. |
| B-26 | L | `backend/controllers/aiController.js:8` vs commit `1efffad` | Commit message says "Switch AI Advisor to Gemini 3.8 Flash", but the code uses `gemini-2.5-flash` with `gemini-2.0-flash` fallback. Confirm intended model. |
| B-27 | L | `backend/controllers/transactionController.js:289-299` | CSV export has no formula-injection escaping. Names beginning with `=`, `+`, `-`, `@` can execute in spreadsheet apps. |
| B-28 | L | `backend/server.js:14-18` | `dns.setServers(['8.8.8.8', ...])` runs in every non-production environment and changes process-wide DNS. Dev-only, but surprising for other developers. |
| B-29 | L | `backend/middlewares/authMiddleware.js:23` | If the user was deleted, `req.user` is null and downstream controllers throw. Should return 401. |

---

## 5. Financial Calculation Inconsistencies

These are the most important correctness issues. The same concept (spend vs budget, savings rate, "balance") is computed differently in different places.

| # | Concept | Where | How it differs |
|---|---|---|---|
| F-01 | Budget spend | Dashboard `BudgetStatus` uses all-time `/plaid/summary` (`DashboardPage.js:66,237-241`) | All-time spend, not the selected period |
| F-02 | Budget spend | Health score (`plaidController.js:638-684`) | Spend within the requested range (default: all time) compared with a monthly limit |
| F-03 | Budget spend | Insights (`insightsService.js:113-126`) | Current calendar month only (correct for monthly limits) |
| F-04 | Budget spend | Advisor (`aiController.js:139-147`) | Current calendar month only |
| F-05 | Budget spend | Alert emails (`notificationService.js:30-31,70-72`) | All-time expenses, Plaid token broken (see B-03/B-04) |
| F-06 | Budget matching | All of the above | Plaid codes vs manual/statement labels (B-07), so non-Plaid spend is never counted against Plaid-keyed budgets |
| F-07 | Health score credit points | `plaidController.js:593-628` | Linked users always get 30 credit points, even with no credit cards. Unlinked users get 0. Maximum score is 70 without Plaid and 100 with Plaid. |
| F-08 | "Balance" | Dashboard "Net Balance" (`DashboardPage.js:199-203`, `utils/transactions.js` `summarizeTotals`) | Period income minus expenses. Net Worth card uses account balances. Same label family, different concepts. |
| F-09 | Savings rate | Dashboard: selected period. Health score: requested range. Insights and advisor: current month. Savings rate formula is consistent, but the window is not. |
| F-10 | Month boundaries | Monthly chart: server-local `getFullYear/getMonth` (`plaidController.js:414-417`). Insights: UTC (`insightsService.js:42-43`). Date-range filter: browser-local (`utils/transactions.js:59-74`). | For an IST user, a transaction at 00:30 IST on the 1st lands in the previous month in the chart and insights (UTC) but in the current month in the dashboard filter. |
| F-11 | Currency | Preference stored (`User.currency`, INR/USD), but `formatCurrency` defaults to INR and Bills, Goals, Investments, and emails hardcode `$` | Displayed amounts are inconsistent for USD users and mislabeled for INR users |
| F-12 | Transfers | `statementParser.js`, Plaid mapping | Transfers between a user's own accounts are counted as both income and expense, inflating both |
| F-13 | Refunds | Plaid and statement mapping | Refunds are counted as income, which inflates savings rate |
| F-14 | Negative manual amounts | `transactionController.js:152-170` | Create accepts negative amounts; `Math.abs` then hides the sign, so the transaction's effect is unpredictable |
| F-15 | AA balance | `aaController.js:103-110,134-144` | Balance is `openingBalance + net(last two months of synthetic rows)`. It is not derived from history, and it resets to that formula on every sync. This must not reach production as a real balance. |
| F-16 | Duplicate detection vs real data | `statementParser.js:212-222`, `transactionImportService.js` | Hash includes date, amount, and narration. Legitimate repeats are dropped (B-21). AA and statement imports for the same account are not reconciled. |

What is correct: the Plaid sign mapping (`amount < 0` is income) is applied consistently in `plaidController.js:145` and `utils/transactions.js:122`. The insights monthly logic and budget-over-limit rule are sound for monthly budgets.

---

## 6. Security Findings

| ID | Sev | Location | Finding and fix |
|---|---|---|---|
| S-01 | C | `backend/controllers/aaController.js:7,226` | Hardcoded demo OTP accepted in all environments. Gate behind `NODE_ENV !== 'production'` and remove before real AA integration. |
| S-02 | H | `backend/server.js:180-193` | Unauthenticated endpoint that emails all users. Remove, or protect with admin auth and a secret header. |
| S-03 | H | `backend/controllers/goalController.js:33` | Mass assignment; goal ownership can be changed. Use an allow-list (`name`, `targetAmount`, `deadline`) and `$inc` for contributions. Also verify ownership in the query. |
| S-04 | H | `backend/controllers/userController.js:262-290`; `backend/routes/userRoutes.js:24` | 2FA disable requires only a valid JWT. Require current password and a valid TOTP code. |
| S-05 | H | `backend/controllers/userController.js:24,60` | Unvalidated `req.body.email` and `password` go straight into queries. An object such as `{"$ne": null}` matches any account, so one password guess can target an arbitrary user. Enforce `typeof === 'string'` on all auth inputs. |
| S-06 | H | `backend/utils/encryption.js:6-7`; `backend/controllers/plaidController.js:36-47` | Encryption key is `SHA-256(JWT_SECRET)`, with no KDF and no separate key. Rotating `JWT_SECRET` (to log everyone out) makes all Plaid tokens undecryptable. `getPlaidAccessToken` then silently returns null and the user looks "manual only." If `JWT_SECRET` is unset, the key is derived from the string `"undefined"`. Use a dedicated `ENCRYPTION_KEY` with HKDF and fail on startup if missing. |
| S-07 | H | Backend dependencies | Production advisories: `mongoose` 8.0.0–8.24.6 (critical: `$nor` sanitization bypass and prototype pollution), `proxy-addr` (critical: IP spoofing, affects rate limiter keying), `nodemailer` ≤10.1.3 (SMTP command injection), `axios` ≤1.19.0 (SSRF via NO_PROXY, prototype pollution), `body-parser` 2.0–2.3.0 (DoS), `jws` <3.2.3 (HMAC verify), `path-to-regexp` 8.0.0–8.3.0 (ReDoS), `form-data` 4.0.0–4.0.5. Run `npm audit fix` after review, and pin patched versions. |
| S-08 | M | `frontend/src/config/api.js:7-13`; `AuthContext.js:9-11` | JWT (30 days) stored in `localStorage`, readable by any XSS. Many components bypass the `api` instance and read `user.token` themselves (Bills, Goals, Investments, Profile, BudgetForm). Move to httpOnly cookies, or at minimum shorten lifetime and add refresh tokens. |
| S-09 | M | `backend/controllers/userController.js:142-180`; `userController.js:16-49` | No token revocation. Changing a password does not invalidate existing JWTs. Add `tokenVersion` to the User model and check it in `protect`. |
| S-10 | M | `backend/controllers/userController.js:16-49` | Registration does not enforce a password length (change-password requires 8). Email is not format-validated. |
| S-11 | M | `backend/controllers/userController.js:212-259,293-336` | TOTP has no replay protection (a code can be reused within the ±1 window). `tempToken` (5 min) is not single-use. The 2FA verify rate limit (20 per IP per 15 min) is the only brute-force guard; add a per-account lockout. |
| S-12 | M | `backend/server.js:80-108` | Rate limiter is in-process memory keyed by `req.ip`. It resets on restart and does not share state across instances. The `trust proxy 1` setting is correct only behind a single proxy (Render), and `proxy-addr` has a spoofing advisory. |
| S-13 | M | `backend/server.js:72-76` | Security headers are set manually. Use `helmet` for CSP, HSTS, and referrer policy. No CSP is set on the API or frontend. |
| S-14 | M | `backend/services/notificationService.js:61,81` | HTML injection in emails via unescaped `user.name` and `bill.name`. |
| S-15 | L | `backend/controllers/transactionController.js:289-299` | CSV formula injection (B-27). |
| S-16 | M | `backend/controllers/aiController.js:206-216` | Full bank balances, budgets, bills, and goals are sent to Google Gemini on every question. This is a third-party data transfer; disclose it in the privacy policy and minimize fields (no account identifiers, rounded values, or only the fields the question needs). |
| S-17 | M | Data lifecycle | No account deletion, no data export, no retention policy. Required for user rights under India's DPDP Act (2023). |
| S-18 | L | `frontend/.env` (tracked) | Contains only `REACT_APP_API_URL` (not a secret), but it is tracked despite being listed in `.gitignore`. |
| S-19 | L | Repository | 1,836 `node_modules` files are committed (`git ls-files | grep node_modules`) even though `.gitignore` lists `node_modules/`. Run `git rm -r --cached backend/node_modules frontend/node_modules` after confirming nothing else depends on them. Consider history rewrite if the repo is shared publicly. |

Positive controls observed: bcrypt (salt 10) for passwords; AES-256-GCM with random IV and auth tag for Plaid tokens; owner-scoped queries for transactions (`{ _id, user }`); escaped regex in list search; `escapeHtml` in the PDF report; CORS allow-list; generic login error messages; `protect` on all private routes; CSV size cap (2 MB) and 5,000-row cap on import; AI prompt instructs the model to treat profile data as data.

---

## 7. Performance and Scalability

| ID | Sev | Finding | Recommendation |
|---|---|---|---|
| P-01 | H | Plaid transactions are re-fetched from scratch on each request (up to 20 pages), for summary, monthly, health, insights, and advisor. A single dashboard load can trigger dozens of Plaid calls. | Persist `transactions/sync` cursor per item, store transactions in Mongo keyed by `transaction_id`, and update via webhooks. |
| P-02 | M | Dashboard load issues roughly 6 requests plus Plaid link-token creation and the health, insights, and net-worth widgets, with no caching. | Consolidate into a dashboard endpoint or use short-TTL caching per user. Create the Plaid link token only when the modal opens. |
| P-03 | M | `GET /api/transactions` returns the full list when no `page` or `limit` is passed; the dashboard relies on that. | Always paginate, or use a summary endpoint for dashboard totals. |
| P-04 | M | `runChecks` loads every user document (including the password hash), then runs sequential per-user queries and emails. | Stream users with a cursor, project only needed fields, and process in batches with a concurrency limit. |
| P-05 | L | Missing indexes: `Bill` (`{user, dueDate}`) and `Goal` (`{user}`). `Transaction.txnHash` should be a unique partial index. | Add indexes and migrate. |
| P-06 | L | Rate-limiter `Map` grows unbounded until 5,000 entries and sweeps only then. | Use a TTL store or `express-rate-limit` with Redis if scaling beyond one instance. |
| P-07 | L | TransactionsPage fetches all rows then paginates client-side. | Acceptable at current scale; switch to server pagination when data grows. |

---

## 8. Tests and Dependencies

**Backend tests (run during this audit):** `npx jest` in `backend/` → 2 suites, **45 passed, 0 failed**. Models are mocked; no DB connection in test mode.

Covered: AES encryption round-trip and tamper detection; insights rules; transaction list/create/update/delete (auth scoping, validation); statement parsing (Canara, SBI formats, hashing); statement import (dedupe, dry run); AA consent flow; `detectRecurring`; user register and duplicate-email response.

Not covered: Plaid controller (all endpoints), 2FA setup/verify/disable/login, password change, profile update, budgets, goals, bills, AI advisor and smart-answer engine, notification service, cron, mailer, AA sync, and all frontend code. There is no integration test against a real MongoDB instance.

**Frontend tests:** only the CRA template test (`App.test.js`), which will fail (B-24).

**Dependency health:**
- Backend: 2 critical, 6 high (S-07). `json2csv` is pinned to a pre-release (`6.0.0-alpha.2`). `speakeasy` appears unmaintained; `otplib` is the usual replacement (verify on npm before switching).
- Frontend: `react-scripts` 5 (Create React App) is deprecated; `npm audit` reports 3 critical and 39 high in production dependencies, mostly transitive from the CRA toolchain. Migrating to Vite would remove most of these.
- No lint, formatter, or CI configuration is present in the repository.

---

## 9. UI and UX Improvements

1. **Dashboard refresh flashes a full-page spinner** (B-15). Use a non-blocking refresh indicator and keep form state.
2. **Clarify "Net Balance"**. It is period income minus expenses, not a bank balance. Rename to "Net cash flow" and show the period label next to it.
3. **Make the period explicit everywhere.** The subtitle says KPIs follow the selected period, but Budget Status and health score do not. Either filter them or label them "All time" / "This month."
4. **Budget categories should be a shared list** used by the form, manual transactions, statement mapping, and Plaid mapping, with a label for each (see B-07). Show "monthly" in the budget UI.
5. **Currency:** use the user's currency preference through `formatCurrency` everywhere. Remove hardcoded `$`.
6. **Bills:** separate "Overdue", "Due in 7 days", and "Paid"; add mark-paid, edit, delete, and recurring rollover.
7. **Goals:** add edit, delete, deadline input, and an "Add funds" that posts a contribution instead of a new total. Show a projected completion date.
8. **Surface errors.** Several forms only `console.error` and show nothing (BudgetForm, BillsPage, GoalsPage). Use the existing toast system.
9. **Investments:** guard against missing securities, show a "Last updated" time, and format with the user's currency.
10. **Account Aggregator:** the simulated flow must be labeled as a demo everywhere until a real integration exists. Show the bank's real balance source and last sync time.
11. **Consistency:** the axios instance with interceptors is bypassed in several pages, so 401 handling is inconsistent. Route all calls through `api`.
12. **Accessibility:** verify keyboard focus and labels on the budget and goal forms (`placeholder` is used as the only hint in several inputs).

---

## 10. Missing Features

| Priority | Feature | Why |
|---|---|---|
| P0 | Real AA integration (Setu FIU data fetch) or remove the AA card | Current balances are fabricated |
| P0 | Plaid environment selection via `PLAID_ENV` | Production linking is impossible |
| P0 | Password reset (mailer already exists) | Users are locked out with no recovery |
| P0 | Account deletion and data export | DPDP Act compliance |
| P1 | Goal and bill edit/delete; bill paid state; recurring rollover | Core features are incomplete |
| P1 | Budget periods (monthly) with history | Budgets currently have no time concept |
| P1 | Transfer detection and refund netting | Income and expense are overstated |
| P1 | Plaid webhooks and cursor persistence | Required for cost and freshness |
| P1 | Unlink bank / Plaid `item/remove` | Currently orphans tokens |
| P2 | Multi-currency conversion | Currency preference is stored but unused |
| P2 | Per-user timezone for notifications and month boundaries | Currently server-local or UTC |
| P2 | Notification center and unsubscribe links | Email is the only channel and has no opt-out link |
| P2 | Audit log for security-relevant actions (2FA changes, password changes, linking) | Investigation and trust |
| P2 | Net worth history over time | Only a point-in-time value exists |

---

## 11. Recommended Implementation Roadmap

### Phase 0: Security and data-integrity hotfixes (about 1 week)
Blocks any public deployment.
1. Remove or protect `GET /api/test-notifications` (S-02).
2. Allow-list goal fields and verify ownership in the update query; use `$inc` for contributions (S-03, B-09, B-11).
3. Require password and TOTP for 2FA disable (S-04). Block `generate2FASecret` when 2FA is enabled (B-23).
4. Enforce string types on `email` and `password`; add password length and email format checks on register (S-05, S-10).
5. Gate the demo OTP behind a non-production flag (S-01).
6. Add `ENCRYPTION_KEY` (HKDF-derived) and fail startup when `JWT_SECRET` or `ENCRYPTION_KEY` is missing (S-06).
7. Add `PLAID_ENV` switching in the main Plaid controller (B-02).
8. Upgrade patched dependencies: `mongoose`, `nodemailer`, `axios`, `body-parser`, `jws`, `path-to-regexp`, `form-data`, `proxy-addr` (S-07). Run the existing 45 tests after each bump.
9. Untrack `node_modules` and `frontend/.env` (S-18, S-19).

### Phase 1: Financial correctness (about 1–2 weeks)
1. Create one shared category taxonomy used by budgets, manual transactions, statement mapping, and Plaid mapping. Migrate existing data (B-07, F-06).
2. Make budgets monthly: budget spend = current calendar month in the user's timezone, everywhere (F-01 to F-05).
3. Fix alert emails: decrypt the Plaid token, filter to current month, de-duplicate (once per budget per month), and use the user's currency (B-03 to B-06).
4. Health score: award credit points only when credit accounts exist, or drop the component when unlinked. Score the current month (F-07).
5. Introduce one timezone utility for month boundaries used by the server, insights, and the client (F-10).
6. Add `type` and sign validation on create, and `limit` validation on budgets (B-19, B-20, F-14).
7. Rename dashboard "Net Balance" and label every period (F-08, F-09, UX 2–3).
8. Make duplicate detection occurrence-aware (count repeated rows) and make `txnHash` a unique index (B-21).
9. Add transfer detection and refund netting rules (F-12, F-13).

### Phase 2: Data pipeline and performance (about 2 weeks)
1. Persist Plaid `transactions/sync` cursors per item; store transactions with `transaction_id`; handle `added`, `modified`, and `removed`; add webhooks (P-01, B-17).
2. Support multiple linked Plaid items per user; add unlink (`/item/remove`) (B-18).
3. Consolidate dashboard data into one endpoint with caching; create link tokens on demand (P-02).
4. Server-side pagination everywhere; stop returning unbounded lists (P-03).
5. Batch and stream the notification job (P-04).
6. Add indexes (P-05).
7. Replace the in-memory rate limiter with a shared store when running more than one instance (S-12, P-06).

### Phase 3: Security hardening and compliance (about 2 weeks)
1. Move the JWT to httpOnly cookies with refresh tokens, or shorten lifetime and add `tokenVersion` revocation (S-08, S-09).
2. Replace `speakeasy` (verify first); add TOTP replay protection and per-account 2FA lockout (S-11).
3. Add `helmet` with CSP and HSTS (S-13). Escape HTML in emails (S-14) and CSV export (S-15).
4. Minimize and disclose what the advisor sends to Gemini (S-16). Confirm the intended model (B-26).
5. Implement password reset (token with expiry, single use) using the existing mailer.
6. Implement account deletion (cascade all user data) and JSON/CSV export (S-17).
7. Add an audit log for security-relevant actions.

### Phase 4: Real AA integration and product completion (about 3 weeks)
1. Replace the simulated AA path with Setu FIU data fetch, behind a feature flag. Remove synthetic data from production (B-01, F-15).
2. Goals: edit, delete, deadline input, contributions history (B-12).
3. Bills: edit, delete, paid state, recurring rollover, overdue section (B-10, B-13).
4. Investments: guard missing securities; currency formatting (B-14).
5. Multi-currency display and conversion (F-11).
6. Per-user notification preferences, timezone, and unsubscribe (P2 items).

### Phase 5: Engineering quality (ongoing, start in Phase 0)
1. **Tests:** add tests for every Plaid endpoint (mocked client), 2FA flows, password change, budgets, goals, bills, AI engine, and notification selection. Add an integration suite against an ephemeral MongoDB (`mongodb-memory-server`), not the production cluster. Replace `App.test.js` (B-24).
2. **Frontend:** migrate from CRA to Vite (removes most frontend advisories); add React Testing Library tests for the dashboard and budget flows.
3. **CI:** lint (ESLint), format (Prettier), `npm audit` gate, and test run on every PR.
4. **Config:** add `.env.example` for backend and frontend; validate all env vars at startup (JWT, Mongo, Plaid, Setu, Gemini, SMTP).
5. **Logging:** replace the 14 `console.log` calls with a structured logger that redacts tokens and emails.
6. **Code structure:** split `server.js` route wiring from app setup; split `plaidController.js` (767 lines) into transactions, accounts, and analytics modules; move shared calculations (budget spend, savings rate, month ranges) into one service used by controllers, insights, advisor, and notifications.
7. **Frontend API layer:** remove direct `axios` usage in pages; use the `api` instance only.

---

## 12. Limitations of This Audit

- Live behavior was not tested: no Plaid, Setu, Gemini, or SMTP calls were made, and the UI was not run in a browser.
- The frontend was reviewed through targeted reads and pattern searches. `TransactionsPage.js`, `ProfilePage.js`, `LinkBankAccountModal.js`, `AccountAggregatorCard.js`, `SmartInsights.js`, `FinancialHealthScore.js`, `NetWorth.js`, `Navbar.js`, and the login, register, and 2FA pages were not read in full. Findings there may be incomplete.
- `README.md` was not reviewed.
- Dependency advisories come from `npm audit` at audit time and should be re-run after upgrades.
- Some claims about third-party packages (e.g., `speakeasy` maintenance status) should be verified on npm before acting.
