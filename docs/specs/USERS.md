# Users

## Registration

- [x] The first user to register is automatically granted the **admin** role.
- [x] Subsequent users can be added by the admin and should not be able to register themselves.
- [x] Usernames are unique at the database level (unique index on `users.name`): a duplicate answers 409 `Username Already Exists`, also when two requests race between the pre-check and the insert (e.g. concurrent first-user bootstraps). Usernames stay case-sensitive. Duplicates written before the constraint are de-duplicated during the upgrade by renaming the newer rows to `<name>#<id>` (the oldest row keeps the name).

## Request validation

- [x] A missing, empty or malformed request body on session (login), user creation, own-password change and admin user update answers 400 with a "Missing: ..." (or Fastify body-parse) error instead of a 500.

## Passwords and login

- [x] Passwords set or changed (user creation, own-password change, admin update) must be at least 8 characters; a shorter password answers 400 with `Invalid: Password (minimum 8 characters)` and nothing is written.
- [x] Existing shorter passwords remain valid for login (no forced reset): the policy is enforced on set/change only, never on login.
- [x] A login for an unknown username performs a bcrypt comparison against a fixed dummy hash, so a miss costs the same as a wrong password and response timing does not reveal which usernames exist.
- [x] Unknown and existing usernames both answer the generic 403 `Authentication Failed`.
- [x] Failed logins are brute-force limited in memory: at most 10 failures per client IP + username and 30 failures per client IP within a 15-minute sliding window. Exceeding either answers 429 `Too Many Attempts` with a `Retry-After` header; a successful login clears the per-IP+username counter. Both limiters are bounded (at most 10,000 tracked keys, evicting the oldest and sweeping expired entries) so an attacker rotating usernames/IPs cannot grow memory without bound.
- [x] Own-password changes (`PUT /api/users/password`) require an interactive JWT session (API keys get 403) and are limited to 10 wrong old-password attempts per user and per client IP within 15 minutes (`429 Too Many Attempts` with `Retry-After`); success resets both counters.
- [x] `POST /api/users/session` mints a JWT only for an interactive (JWT) session or a successful name/password login; a request authenticated only with `x-api-key` never receives a token (it falls through to the name/password path), so a long-lived API key cannot be exchanged for a fresh session.
- [x] Every JWT carries a `sessionStartedAt` claim and its expiry is `min(now + JWT_VALIDITY_DURATION, sessionStartedAt + JWT_SESSION_MAX_DURATION)`: 30-day sliding validity with a 90-day absolute cap. Renewing through `POST /api/users/session` preserves the original `sessionStartedAt`; a token past the absolute cap is rejected even if its sliding expiry would still be valid. Legacy tokens without the claim stay valid until expiry and acquire the claim on first renewal.
- [x] `GET /api/users/me` reports the caller's `{id, name, role}` from either an interactive JWT session or an API key and never mints a token, so API-key clients (agents, scripts) can resolve their identity without exchanging the key for a session.

## API keys

- [x] Each user has at most one API key: creating a new key replaces the previous key for that user in a single transaction (simultaneous creates cannot leave duplicate or lost rows).
- [x] Creating, rotating or deleting keys requires an interactive JWT session: `POST`/`DELETE /api/users/api-key` (own key) and `POST`/`DELETE /api/users/:id/api-key` (admin) reject anonymous callers with 401 and API-key credentials with 403 `Access Denied`. Reading a key (`GET /api/users/api-key`, `GET /api/users/:id/api-key`) still accepts either credential.
- [x] `expiresAt` on key creation is optional (omitted, `null` or `""` means no expiry); when present it must be a valid ISO date strictly in the future, otherwise the response is 400 `Invalid: expiresAt`. Verification treats a stored key with an unparseable or past expiry as invalid.

## Login with code

- [x] Planner implements the cross-device "login with a code" standard from `@devopsplaybook.io/common-utils` 2.12.0 (`docs/login-with-code.md`): the protocol routes come from the library and Planner supplies only the storage adapter (`LoginCodesStore` over `DbUtils`), the settings, the interactive-session resolver and the session minting.
- [x] The `users_login_codes` table is created by migration `init-0030` (SQLite and PostgreSQL) using the library reference DDL (TEXT columns, camelCase identifiers, unique request-token and code hashes, status/expiry index, no foreign key on the approver).
- [x] `GET /api/users/login-codes/capabilities` reports `enabled`, `available`, code length (8), rotation (30 s), grace (60 s), TTL (300 s), poll interval (2 s) and the step-up flag; every login-code response (including rate-limit rejections) carries `Cache-Control: no-store`, `Pragma: no-cache` and `Vary: Authorization`.
- [x] `POST /api/users/login-codes` creates a request and answers 201 with the request token, the 8-character base20 code and the code/request expiries; the code rotates every 30 seconds while polling, the previous code stays valid for the 60-second grace window, and the request expires after 300 seconds. `POST /poll` returns `pending` (optionally rotated code), `approved` (redeeming the session exactly once), `expired`, `cancelled` or `failed`; redeeming twice answers 409 `ALREADY_USED`.
- [x] The state machine is `pending → approved → consumed` plus `cancelled`/`expired`/`failed`, enforced with compare-and-set SQL: one approval wins, a consumed or approved request cannot be approved or cancelled again, and five code submissions exhaust the request (`attempts_exceeded`).
- [x] The request store is replica-safe without Redis: a single conditional INSERT enforces the instance-wide pending cap (default 100) and answers 429 when full, serialized by a `pg_advisory_xact_lock` on PostgreSQL; lazy cleanup during create removes rows older than 24 hours (bounded to 100 per call).
- [x] Preview and approve require an interactive JWT session: anonymous callers get 401 `UNAUTHENTICATED`, and API keys (including a request that carries both) get 403 `FORBIDDEN`. Preview reveals only the parsed device label, user agent and timestamps for a code that matches a live pending request, and it consumes one attempt; the approver's password is additionally required when `LOGIN_CODE_APPROVE_REQUIRE_PASSWORD` is enabled.
- [x] Redemption re-reads the approving user at poll time and issues a normal Planner JWT (`AuthGenerateJWT`, 30-day sliding validity with the 90-day absolute cap, current `tokenVersion`); an approver deleted before or during redemption never receives a session: the request fails closed as `failed`/`approver_missing` (or 409 `ALREADY_USED` when the approver disappears after the lookup but before the single-use claim) and the consume step refuses approvals whose approver no longer exists.
- [x] Codes and request tokens are never stored or logged in plaintext: the database holds HMAC hashes keyed by `JWT_KEY` (rotating `JWT_KEY` invalidates outstanding requests), audit events contain only the request id, acting user, device label, reason and IP, and neither codes nor tokens appear in audit records or logs.
- [x] Rate limits are configurable (`LOGIN_CODE_RATE_LIMIT_CREATE_MAX` 10/60 s per IP, `LOGIN_CODE_RATE_LIMIT_POLL_MAX` 120/60 s per request token, `LOGIN_CODE_RATE_LIMIT_APPROVE_MAX` 10/60 s per IP for preview/approve/cancel) and reject with 429 `RATE_LIMITED`; additionally, poll requests are capped per client IP (`LOGIN_CODE_RATE_LIMIT_POLL_IP_MAX`, default 120/60 s) regardless of request token, answering 429 `Too Many Attempts` with `Retry-After`, so rotating unknown request tokens cannot bypass the per-token limit. The feature can be disabled with `LOGIN_CODE_ENABLED=false`, which the capabilities endpoint and the UI reflect.
- [x] The library store conformance suite (`registerLoginCodesStoreConformance`) runs against a real temporary SQLite database in `LoginCodesData.spec.ts`; `LoginCodesRoutes.spec.ts` pins the protocol behaviour (statuses, rotation grace, attempts, pending cap, rate limits, step-up, secret-free events).
- [x] The login-code UI follows the application theme (a raised code/device surface, high-contrast code text, and callout-style warning/error states) in light, dark and system modes on desktop and mobile.

## Calendar feed (ICS)

- [x] `GET /api/users/calendar.ics` returns an RFC 5545 ICS feed of the authenticated user's tasks that have a due date, as all-day events (due date → due date + 1 day).
- [x] The feed accepts the user's API key via the `x-api-key` header (preferred) or, for calendar clients that cannot send custom headers, via the `?apiKey=` query parameter (scoped to this route only).
- [x] Every response of the calendar route (including 401/403) carries `Cache-Control: private, no-store` and `Pragma: no-cache`, set before authentication so the API key in the URL and the calendar body are never cached.
- [x] Project visibility is enforced: non-admin users only see tasks from projects they can see; admins see everything.
- [x] Done tasks stay in the feed for 30 days after their last update (same Done-window convention as the dashboard).
- [x] The feed is bounded to the 1000 tasks with the nearest due dates (ordered by due date): larger accounts receive a truncated feed instead of an unbounded response. The 30-day Done window still applies.
- [x] Each event's SUMMARY carries `Project path / Task title` (project hierarchy is encoded in the project name); the event UID is stable so calendar clients update events in place.
- [x] Settings → Profile has a "Calendar feed" section with the subscribe URL in https and webcal variants, copy buttons, and API key regeneration (regenerating invalidates previously subscribed URLs).

_Implementation: [x]=Done [~]=Partial [ ]=Not Started | Last spec review: 2027-01-01_
