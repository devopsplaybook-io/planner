# Changelog

All notable changes to this project are documented here.

This project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.13.0] - 2027-01-01

### Added

- SIGTERM/SIGINT graceful shutdown in the server: the STT child processes
  (ffmpeg/whisper-cli) are terminated, queued transcriptions are rejected, the
  Fastify server is closed, the database is closed, then the process exits (with
  a 10 s force-exit timer and a second-signal fast exit).
- `HEALTHCHECK` in the runtime Docker image and a checksum-verified Traefik
  download in the development proxy script.

### Changed

- Infrastructure, Helm chart, Kustomize and CI hardening:
  - Agent subchart RBAC requires a dedicated ServiceAccount (`rbac.create`
    fails otherwise) and the ClusterRoleBinding name includes the release
    namespace.
  - Default resources sized for the embedded STT engine (requests
    250m/512Mi, limits 2 CPU/2Gi) in the chart and the Kustomize base.
  - NetworkPolicy always selects Ingress and Egress (empty list denies that
    direction); the PDB is rendered only when `replicaCount > 1`.
  - Kustomize base: `Recreate` strategy, chart-level hardening/probes, image
    tag `1.13.0`, `JWT_KEY` secret key name aligned with the chart, and no
    shipped Secret (create `planner-secrets` with `JWT_KEY` first).
  - Docker build context excludes build artifacts; base images, the
    PostgreSQL service image, GitHub Actions and whisper.cpp are pinned and
    verified; workflows use least-privilege `permissions`.
  - The dev dependency-rebuild script is non-destructive by default
    (destructive actions are opt-in flags); the proxy script detects the
    architecture, verifies downloads and no longer exposes the dashboard.
  - Documentation drift fixed (CI workflows list, links, dictation spec
    markers, chart README), minor version bumped to 1.13.0 (chart 0.4.0,
    `planner-llm-agent` subchart 0.2.0).

## [1.12.0] - 2027-01-01

### Added

- Shared design tokens for soft states, overlays, shadows, radii and z-index
  layers, plus an extended theme contract test validating dynamic CSS
  variables; unit-test coverage for web components (including the split
  dialog components), composables, stores and utilities.

### Changed

- Web performance: `ProjectSelect` repositions from scroll/resize/observer
  events instead of a perpetual `requestAnimationFrame` loop; Kanban and
  calendar group tasks through computed maps instead of per-render/per-cell
  scans.
- Theming now consumes `@devopsplaybook.io/common-web` (`useTheme`, prepaint
  theme script, `useAppHeight`, `OfflineBanner`/`useOfflineStatus`, `Loading`,
  `BrowserStorage`); a prepaint migration moves the legacy localStorage
  `theme` value to `UI_THEME` without flashing; dark-mode and hardcoded colors
  use semantic tokens and previously undefined CSS variables were fixed.
- Task, note and template dialogs share the extracted `DescriptionEditor`,
  `AttachmentList` and `CommentThread` components; duplicated helpers/styles
  were consolidated, multi-item flex layouts converted to CSS Grid, and all
  markdown `v-html` output remains on the sanitized render pipeline.
- `AlertMessages` from `common-web` is intentionally not adopted: `AppToast`
  covers the current notification and navigation UX and no alert events are
  emitted.

## [1.11.0] - 2027-01-01

### Added

- `PUT /tasks/:id` accepts an optional `assignees` array of user ids that
  atomically replaces the task assignees (missing, unknown or duplicate ids
  are rejected consistently with task creation; validation and update
  permissions apply), records an `assignees` activity entry when the list
  changes, and keeps existing callers that omit the field unchanged.

### Fixed

- Web task links in markdown are injected on the parsed DOM instead of by
  regex on the HTML string: task ids are only replaced in text nodes outside
  anchors/code blocks, attributes are never rewritten, task titles are escaped
  exactly once (literal `$` sequences and titles with HTML no longer corrupt
  output), and injected badges are sanitized as internal links.
- Task editing sends one `PUT /tasks/:id` request including `assignees`
  instead of N per-assignee requests, and task detail loads ignore stale
  responses when the selected task changes.
- Inbox refresh no longer shows the loading state or drops already loaded
  entries: background polling silently merges the first page, keeps item
  object identity, and stale page responses after a filter change are
  ignored; the selected filter tab now reflects the store filter.
- Recommendation regeneration can be cancelled when leaving the page, guards
  against overlapping runs and stale poll results, and surfaces
  timeout/failure errors as a dismissible banner.
- Auth store tolerates corrupt stored session values instead of throwing on
  startup; dictation/inbox API paths encode job ids.
- Replaced native `alert()`/`confirm()` browser dialogs with the in-app
  `ConfirmDialog` and toast notifications on settings, calendar, admin
  projects, inbox entries and notes/task dialogs; added task title validation
  (required, max 200 characters) in create/edit dialogs, race guards for notes
  search and task detail loading, and improved theme-color, PWA icons and
  service worker notification link validation.
- Removed the unused `mitt` dependency, dead light-theme navigation CSS and
  limited the command palette shortcut to unmodified Ctrl/Cmd+K.

## [1.10.0] - 2027-01-01

### Changed

- LLM layer consolidated onto `@devopsplaybook.io/common-utils` `HttpRetry`:
  the four duplicated call+retry loops (`TaskImprove`, `Recommendation`,
  `Dictation` polish/actions/summaries and `DictationAsk`) now go through one
  `LlmComplete` adapter with shared full-jitter backoff and error
  classification; request payloads (`temperature`/`max_tokens`), parsing,
  fallback and single-attempt `DictationAsk` semantics are unchanged.
  `DictationLlmRetryDelayMs` was removed.
- DB layer hardening: PostgreSQL pool `error` handler (idle-client failures
  no longer crash the process), a failed `SELECT 1` init check closes the pool
  and fails fast, configurable timeouts
  (`DATABASE_POSTGRES_CONNECTION_TIMEOUT_MS` default 10000,
  `DATABASE_POSTGRES_IDLE_TIMEOUT_MS` default 30000,
  `DATABASE_POSTGRES_STATEMENT_TIMEOUT_MS`, `DATABASE_POSTGRES_QUERY_TIMEOUT_MS`
  and `DATABASE_POSTGRES_IDLE_IN_TRANSACTION_TIMEOUT_MS` default 60000, `0`
  disables the last three), a bounded LRU cache for SQLite prepared
  statements, and the SQL-aware shared `convertToPostgresPlaceholdersCached`
  converter (literal `?` inside quoted strings and comments is now preserved).
  No new OpenTelemetry metric instruments were added.
- PostgreSQL deployments outside `DEV_MODE=true` now require a non-empty
  `DATABASE_POSTGRES_PASSWORD`; startup fails fast with a clear message (local
  development with `DEV_MODE=true` falls back to the `planner` default with a
  warning). The shared DB facade was not adopted (documented in
  `planner-server/src/utils/DbUtils.ts`).

## [1.9.0] - 2027-01-01

### Changed

- Dictation / STT hardening: uploads are streamed with a hard size cap and
  guaranteed close-before-cleanup; applying actions is idempotent through
  reserve/finalize rows; only one processing meeting import per user is
  allowed (new migration `init-0034`, sqlite + postgres); inbox conversions
  are claimed in a transaction to prevent double submits; recent/inbox list
  queries use narrow projections with bounded previews; long-polling cancels
  on client disconnect and `GET /api/dictation/:jobId` is rate-limited
  (`RATE_LIMIT_DICTATION_JOB_MAX`, default 3000/h); `source=import` on
  `POST /api/dictation` falls back to `dictation` and unknown `source` on
  `/jobs` returns 400; kept audio retention follows the audio window and is
  disabled when `DICTATION_AUDIO_KEEP_MAX_MB <= 0`; inbox/badge exclude
  expired jobs; meeting summary failure marks the import job as error while
  keeping the transcript; import audio shorter than
  `DICTATION_IMPORT_MIN_DURATION_SECONDS` (default 30, 0 disables) is
  rejected; external STT uses `STT_API_TIMEOUT_MS` (default 120000) and LLM
  retries use jittered delays; embedded STT runs through a two-lane queue
  shared with silence detection; telemetry spans link to job/import roots
  including `dictation.polish`; child process output is bounded and UTF-8
  safe; polish prompt adds an injection guard; bench CLI validates model
  names and URLs.

## [1.8.0] - 2027-01-01

### Changed

- Comment bodies for tasks, task templates and notes may now be up to
  50,000 characters instead of 10,000, aligned with the task description
  limit.

## [1.7.0] - 2027-01-01

### Changed

- Task templates: moving a template now requires update permission on the
  source project (archived sources reject moves), deleting requires the full
  "all" permission and rejects archived projects, and a template update with
  assignees/labels is applied in one transaction (`TaskTemplatesReplace`).
  Template title/description/priority/checklist and comment bodies are
  validated with the shared task validators (400 instead of 500 on bad input).
- Notifications: due-date reminder claims are per recipient and channel
  (`push`/`digest`) so one user's send no longer blocks another; claims are
  released on transient failures so the next run retries, users without a
  subscribed device are skipped before claiming, the reminder query is bounded
  (30-day overdue look-back, 200-row keyset pages) and old log rows are pruned
  (90 days). Task-update notifications batch subscription lookups with bounded
  concurrency. An invalid `WEB_PUSH_SCHEDULE_CRON` is logged and skipped at
  startup instead of throwing (recommendation scheduling behaves the same).
  Migration `init-0033` extends the `push_notifications_log` primary key to
  `(taskId, dueDate, kind, userId, channel)` and discards legacy rows (which had
  no recipient), so a reminder already sent before the upgrade may fire once
  more on the first run after it.
- Database migrations: SQL statement splitting understands nested block
  comments; SQLite runs each non-PRAGMA run inside a transaction and records the
  migration in the last one (PRAGMAs stay outside and foreign-key enforcement is
  restored on failure); PostgreSQL serializes concurrent runners with a session
  advisory lock on a dedicated connection before reading the applied list.
- Tasks: dependency validation batch-loads referenced tasks and their projects
  (constant query count); cloning a task copies attachments and inserts all rows
  in one transaction, removing copied files when it fails; the Cancel
  permission is evaluated on the state transition so a title suffix and a Done
  status sent in two updates still require the "all" permission; task/note
  comment bodies are validated (non-empty string, at most 10000 characters);
  new `init-0032` migration deduplicates `note_labels`/`task_template_labels`
  and adds unique indexes plus composite `dateCreated` list indexes.
- Projects: the server enforces the project hierarchy rules (name
  normalization, case-insensitive uniqueness, delete blocked while sub-projects
  exist) and `PUT /api/projects/:id` accepts `cascadeRename: true` to rewrite
  descendants atomically (blocked when a descendant is archived). Project
  creation is transactional, removing statuses resets affected tasks to the
  first status and clears stale template initial statuses.
- Notes: title/description are validated like tasks, inline attachments serve
  audio files with their proper MIME type, and duplicate labels are ignored.
- Recommendation: statistics queries are bounded and deterministically ordered
  (500 tasks per query, 100 tasks in the cached JSON), cached files are pruned
  (unknown users, older than 30 days), stored error text no longer echoes raw
  provider errors, and the LLM prompts wrap user task text in `<task_data>` tags
  with an instruction to treat it as untrusted data (task improve prompts
  guard the same way).
- Cleanup: runs take a cross-process lease in the `metadata` table so
  replicas do not run cleanup concurrently.
- Shared helper cleanups: IN-list queries are chunked, and `ProjectHierarchy`
  mirrors the web client rules on the server.

## [1.6.0] - 2027-01-01

### Security

- API-key management now requires an interactive JWT session: `POST`/`DELETE
  /api/users/api-key` (own key) and `POST`/`DELETE /api/users/:id/api-key`
  (admin) reject API-key credentials with 403, so a long-lived key can no
  longer create, rotate or revoke keys. `GET` endpoints still accept either
  credential; API keys keep working for other routes and the calendar feed.
- Brute-force limiters: failed logins are capped at 10 per client IP + username
  and 30 per client IP per 15 minutes; own-password changes are capped at 10
  wrong old-password attempts per user and per client IP per 15 minutes. Both
  answer 429 `Too Many Attempts` with `Retry-After`, and their in-memory maps
  are bounded (10,000 keys, expired entries swept, oldest evicted).
- `TRUST_PROXY` configures Fastify's `trustProxy` (default
  `loopback,linklocal,uniquelocal`) so login/password limiters, login-code
  limits and audit event IPs see the real client IP behind an ingress; set
  `TRUST_PROXY=false` when the server is directly exposed.
- Absolute session cap: sessions keep their 30-day sliding validity but can no
  longer be renewed beyond 90 days (`JWT_SESSION_MAX_DURATION`, default
  `7776000`). Issued JWTs carry `sessionStartedAt`, renewals preserve it and
  tokens past the cap are rejected. Existing sessions acquire the cap on first
  renewal.
- Transactional user bootstrap and admin guards: first-admin bootstrap is
  serialized (exactly one concurrent bootstrap wins), admin updates/deletes
  re-check the last-admin invariant inside a transaction so concurrent
  demotions/deletes cannot leave zero admins.
- Login-code hardening: poll requests also have a per-client-IP limit
  (`LOGIN_CODE_RATE_LIMIT_POLL_IP_MAX`, default 120/60 s) on top
  of the per-request-token limit; redemption fails closed when the approving
  user was deleted (`approver_missing`, no session issued).
- Calendar feed responses (including 401/403) carry `Cache-Control: private,
  no-store` and `Pragma: no-cache`; the `x-api-key` header is documented as the
  preferred authentication over the `?apiKey=` fallback.
- Security headers: CSP images are restricted to `'self' data: blob:` (remote
  `https:` images removed) and every response without its own policy carries
  `Strict-Transport-Security: max-age=31536000; includeSubDomains`. The inline
  script hash scan retries when the web root is absent at startup.

### Added

- API-key creation validates `expiresAt`: it must be a valid future ISO date
  when provided (`400 Invalid: expiresAt` otherwise); creating a key replaces
  the previous key atomically in one transaction.
- Migration `init-0031` (SQLite and PostgreSQL) adds indexes
  `idx_api_keys_keyHash` and `users_login_codes_previous_code_hash`.
- Atomic, validated runtime configuration reload: a new config file is built
  and validated into a snapshot before being published in one step; failing
  reloads keep the running configuration. Settings that only apply at startup
  (port, trust proxy, multipart size, CORS, database/data dirs, `DEV_MODE`, all
  `LOGIN_CODE_*` and registration-time `RATE_LIMIT_*` maxima) log a warning
  when changed and require a restart.

### Rollout notes

- API-key clients can no longer create, rotate or revoke API keys; they must
  sign in interactively in the browser to manage keys. Existing API keys
  continue to authenticate API requests and the calendar feed.
- The default `TRUST_PROXY` honors `X-Forwarded-For` from loopback/cluster
  proxies; set `TRUST_PROXY=false` if the server is exposed directly.
- Existing sessions without a `sessionStartedAt` claim remain valid until
  their current expiry and acquire the 90-day cap on first renewal.

## [1.5.1] - 2026-12-31

### Changed

- Dependency refresh for both applications: `@devopsplaybook.io/common-utils`
  2.25.0, `@devopsplaybook.io/otel-utils` 1.22.2,
  `@devopsplaybook.io/otel-utils-fastify` 1.16.0, `@fastify/compress` 9.4.3,
  `@fastify/rate-limit` 11.3.1, `axios` 1.23.0, `fastify` 5.12.10, `node-cron`
  4.7.0, `typescript` 7.1.2, `oxlint` 1.100.0, `@swc/core` 1.16.32 and `tsx`
  4.23.18 on the server; `@devopsplaybook.io/common-web` 0.23.2,
  `@devopsplaybook.io/common-utils` 2.25.0, `axios` 1.23.0, `pinia` 4.1.1,
  `@pinia/nuxt` 1.0.4, `marked` 18.4.5, `dompurify` 3.5.3, `vue-tsc` 3.4.5,
  `typescript-eslint` 8.79.0 and `@vitejs/plugin-vue` 6.1.2 on the web. Every
  update stays within the declared major of each package.
- Shared-library behaviour picked up by the server: common-utils 2.25 defaults
  to the new `DB_TELEMETRY_MODE=parented` policy, so parentless DB calls no
  longer emit one root trace per call (slow or failing ones still do,
  backdated); `AuthGetLiveUser` and API-token resolution now create child spans
  only under an existing request span. otel-utils-fastify 1.16 adds opt-in
  slow-list deferred request tracing; otel-utils 1.22.2 is dependencies only.
  The Planner session policy is unaffected: the server keeps its own `Auth` and
  does not use `ConfigBase`.
- `TaskTemplatesScheduler.scheduleTemplate` now logs and skips a stored
  schedule that `node-cron` refuses instead of throwing: 4.7 rejects several
  malformed expressions 4.6 accepted (`0* * * * *`, `0 25-2 * * *`,
  `0 0 1 JanFeb *`), and one legacy task-template row must not abort the
  startup scheduling of the others. Routes keep validating new expressions with
  `cron.validate`, and the shipped schedules (`*/15 * * * *` for the due-date
  sweep, `0 0 * * *` for recommendations) are unaffected.
- Overrides: `@fastify/static > minimatch` floor `^11.0.13` → `^11.0.31`
  (clears the minimatch globparts-amplification DoS and `escape()` advisories in
  the static-file chain). `follow-redirects` `^1.16.3`, `cross-spawn` `^7.1.2`
  and `@fastify/static > glob` `^14.0.9` are already the newest of their lines.
- Non-breaking lockfile fixes from `npm audit fix`: `semver` 7.8.5 → 7.8.6 and
  the `@babel` `semver` 6.3.1 → 6.3.2 backport (range-parsing ReDoS), `js-yaml`
  3.15.2 → 3.15.3, `glob` 13.0.6 → 13.0.7 on the server; `node-forge` 1.4.4 →
  1.7.0, `tar` 7.5.21 → 7.5.24, `postcss-selector-parser` 7.1.6 → 7.2.1,
  `readdir-glob` 3.0.0 → 3.0.1 and the `minimatch` 11.0.31 floors on the web.
  `npm audit --omit=dev` keeps a single unfixed server chain (`@fastify/static`
  → `glob` 14) and the residual web findings are build-time chains pinned by
  their parents.
- CI: the pinned `common-utils` PR Verify and Main Build workflows move
  `5e114a6` → `ba0cf4c` (the workflow files are identical between the two
  commits; the pin now tracks current `main`). `actions/checkout@v7.0.1`,
  `actions/setup-node@v7.2.0`, `azure/setup-helm@v5.1.0`, the pinned Helm
  `v3.22.2` and kubeconform `v0.8.0` are already the latest of their lines.
- Helm chart: chart `version` 0.2.1 → 0.2.2 with `appVersion` 1.2.1 → 1.5.1, so
  the default image tag tracks the released application again. The chart CI
  fixture images move to `busybox:1.38`.

### Not upgraded

- `typescript` stays at `^6.0.3` in `planner-web`: `vue-tsc` 3.4.5 depends on
  `@volar/typescript` 2.5.0-alpha.3, which still requires `typescript <7` (7.x
  drops the `typescript/lib/tsc` entry point `nuxt typecheck` resolves), and
  `typescript-eslint` 8.79.0 requires `typescript >=4.8.4 <6.1.0`.
  `@devopsplaybook.io/common-web` 0.23.2 stays on 6.0.3 for the same reason.
- `@vite-pwa/nuxt` stays at `^1.1.1`: v2.0.5 still migrates the module to
  `unplugin-pwa` and exposes no `workbox.importScripts` option (no occurrence of
  the key in the published package, which is how `sw-push.js` is attached to the
  generated service worker for Web Push and the `share_target` audio import).
  Adopting v2 means rewriting the worker as an `injectManifest` source, which is
  a separate change with a browser-side validation step.
- Docker: `node:26-alpine` is already the latest build — it resolves to
  `26.15.1-alpine3.25` (verified by digest), and Node 27 is not yet an LTS
  release. `whisper.cpp` `v1.9.6` is still the latest release.
- Helm 4 (`v4.3.3`) is not adopted for the CI tool pin: it strictly parses
  `Chart.yaml` and warns `unknown field "license"` on both charts, and it pads
  `helm template` output with extra blank lines. Production renders with Helm 3
  (Flux), so moving the chart to Helm 4 metadata is a separate migration.
- The `postgres:16-alpine` test service stays on the deployed major 16 (the
  rolling tag already resolves to the newest 16.x patch, 16.16); bumping it is a
  database upgrade decision, not a dependency refresh.

## [1.5.0] - 2026-12-21

### Changed

- `planner-server` no longer emits the 12 dictation and STT OpenTelemetry
  metrics `dictation.jobs`, `dictation.job.duration`,
  `dictation.stage.duration`, `dictation.queue.duration`, `dictation.errors`,
  `dictation.actions.proposed`, `dictation.actions.resolution`,
  `dictation.actions.applied`, `dictation.notifications.sent`,
  `stt.model.prepare`, `stt.model.prepare.duration` and `stt.no_speech`.
  Spans, logs, audit events and all other metrics (action undo, ask,
  long-form import jobs/duration, chunks/duration, summary duration and inbox
  conversions) are unchanged.

## [1.4.0] - 2026-12-19

### Added

- The Tasks (Kanban) view now offers the label filtering available in the
  dashboard. Only tasks carrying every selected label are shown (AND
  semantics), composing with the project subtree filter and the Done 30-day
  window, and the selection is stored in the `?labels=` URL parameter so a
  filtered board survives reloads and can be shared or bookmarked.
- A reusable label filtering component (shared by the Dashboard and Tasks
  views) displays the labels as compact, uniformly sized toggle chips on a
  single line that scrolls horizontally when they exceed the width. Clicking
  a chip toggles it in the filter and active chips are highlighted; the
  separate selected-labels box (and the header label autocomplete box) was
  removed from both views since the chips themselves are the toggles. The
  label filter has no title heading above the chips and takes no vertical
  space when there are no labels to show.

### Changed

- CI: the pinned `common-utils` PR Verify and Main Build workflows move
  `67516eb` → `5e114a6`, so PR builds tag the shared `beta` Docker image again
  (in addition to `beta-pr-<number>`) and deployments tracking `beta` pick up
  pull-request builds for review, including this one.

## [1.3.1] - 2026-12-19

### Fixed

- Kanban board columns now spread equally across the full board width; when
  the board is too narrow for all columns at their 250px minimum width, the
  columns wrap onto multiple rows and each row still fills the full width.
  Previously the auto-fill grid left columns stuck at 250px on the left of
  wide screens and left gaps at the end of a wrapped last row.
- Task card titles show the complete task name: a title longer than one line
  wraps onto the next line instead of being cut with an ellipsis, so task
  names are readable on the Tasks board and the dashboard without hovering.

## [1.2.1] - 2026-12-14

### Changed

- Dependency refresh for both applications: `@devopsplaybook.io/common-utils`
  2.18.1, `@devopsplaybook.io/otel-utils` 1.17.2,
  `@devopsplaybook.io/otel-utils-fastify` 1.14.2, `@fastify/compress` 9.4.2,
  `@fastify/multipart` 10.1.10, `axios` 1.22.0, `fastify` 5.12.9, `oxlint`
  1.98.0, `@swc/core` 1.16.30, `tsx` 4.23.16 and `@types/node` 26.6.12 on the
  server; `@devopsplaybook.io/common-web` 0.19.2, `marked` 18.4.1, `dompurify`
  3.5.1, `axios` 1.22.0, `eslint` 10.17.0, `typescript-eslint` 8.76.0,
  `vue-tsc` 3.4.1, `@vitejs/plugin-vue` 6.1.1 and `jsdom` 31.3.0 on the web.
  Every update stays within the declared major of each package; no
  application-code migration was required.
- Shared-library behaviour picked up by the server: the common-utils 2.16 auth
  fix (concurrent request helpers now share one JWT resolution, no more
  spurious 401s, and the login lookup matches `LOWER("name")`), the 2.17
  additive `users_login_codes.previousCodeHash` index, and the 2.18
  `HttpRetry` `Retry-After` support, `LLMClient` timeout validation and
  logger-routed SQL debug output. The Planner session policy is unaffected:
  the server keeps its own `Auth` and does not use `ConfigBase`.
- Overrides: `@fastify/static > glob` `^14.0.7` → `^14.0.9`, a new
  `@fastify/static > minimatch` `^11.0.13` floor and a new `cross-spawn`
  `^7.1.2` floor (three Windows command-injection advisories in the jest dev
  chain). `npm audit --omit=dev` now reports 0 findings for `planner-server`;
  the remaining 18 moderate findings are all in the jest dev chain and
  unfixed upstream.
- CI: the pinned `common-utils` PR Verify and Main Build workflows move
  `574a859` → `67516eb`, which brings the upstream change that stops PR Verify
  from pushing the shared `beta` tag (per-PR images are `beta-pr-<number>`
  only); `actions/checkout@v4` → `v7.0.1`, `azure/setup-helm@v4` → `v5.1.0`,
  the pinned Helm `v3.16.4` → `v3.22.2` and kubeconform `v0.6.7` → `v0.8.0` in
  the Helm Chart workflow, and `actions/setup-node@v7.1.0` → `v7.2.0` in the
  PostgreSQL migration workflow.
- Helm chart: `appVersion` 1.2.0 → 1.2.1 with the root version, chart
  `version` 0.2.0 → 0.2.1. `AGENTS.md` documents the new `beta-pr-<number>`
  tagging.

### Not upgraded

- `typescript` stays at `^6.0.3` in `planner-web`: `vue-tsc` 3.4.1 depends on
  `@volar/typescript` 2.4.33, which still requires `typescript <7` (7.x drops
  the `typescript/lib/tsc` entry point `nuxt typecheck` resolves), and
  `typescript-eslint` 8.76.0 requires `typescript >=4.8.4 <6.1.0`.
- `@vite-pwa/nuxt` stays at `^1.1.1`: v2.0.5 migrates the module to
  `unplugin-pwa` and no longer exposes the `workbox.importScripts` option
  (no occurrence of the key in the published package), which is how
  `sw-push.js` is attached to the generated service worker for Web Push and the
  `share_target` audio import.
- Docker: `node:26-alpine` is already the latest build — it resolves to
  `26.15.0-alpine3.25` (verified by digest against `node:26.15.0-alpine`), and
  Node 27 is alpha-only. `whisper.cpp` `v1.9.6` is still the latest release.
- Helm 4 (`v4.3.3`) is not adopted for the CI tool pin: it strictly parses
  `Chart.yaml` and warns `unknown field "license"` on both charts, and it pads
  `helm template` output with extra blank lines. Production renders with Helm 3
  (Flux), so moving the chart to Helm 4 metadata is a separate migration.
- The `postgres:16-alpine` test service stays on the deployed major 16
  (the rolling tag already resolves to the newest 16.x patch); bumping it is a
  database upgrade decision, not a dependency refresh.

## [1.2.0] - 2026-12-06

### Added

- Optional Planner LLM Agent in the Helm chart, vendored as a disabled-by-default
  subchart at `charts/planner/charts/planner-llm-agent/` (no remote chart
  repository). When enabled it deploys the agent Deployment (heartbeat exec
  probes, non-root UID/GID 10001, hardened securityContext, 30s SIGTERM grace,
  `maxSurge: 0`/`maxUnavailable: 1`), a `50Gi` `/data` PVC, an actions ConfigMap
  (inline or existing, directory-mounted so edits hot-reload), and opt-in
  ServiceAccount and `cluster-admin` ClusterRoleBinding. `PLANNER_API_KEY` and
  the optional Git/GitHub/CLI credentials are read from Secrets; secret values
  are never templated from values. The chart README documents the two-phase
  enable runbook and the security/trust model, and the `Helm Chart` CI lints and
  templates both the disabled and the enabled renderings with assertions.
- The version moves from 1.1.0 to 1.2.0 (root `planner` and `planner-server`).
  No application code changed; the released image carries the updated Helm chart
  and docs.

## [1.1.0] - 2026-12-06

### Added

- Helm chart for the core application at `charts/planner`: an installable,
  Git-sourced chart that mirrors the Kustomize example (non-root UID/GID 1000,
  `/api/status` probes, `/data` PVC, `JWT_KEY` from an existing Secret,
  `config.json` ConfigMap, `Recreate` strategy). It supports SQLite (default)
  or external PostgreSQL and optional ingress, service account, NetworkPolicy,
  PodDisruptionBudget and extra containers/volumes/env; secrets are never
  templated from values. A dedicated `Helm Chart` CI workflow runs
  `helm lint`, `helm template` and `kubeconform`.
- The version moves from 1.0.0 to 1.1.0 (root `planner` and `planner-server`).
  No application code changed; the released image carries the Helm chart docs.

## [1.0.0] - 2026-12-06

### Changed

- Planner is now version 1.0.0. The specification is implemented (projects,
  tasks, notes, task templates, views, users, notifications, dictation and LLM
  recommendations) and the application has been running in production for
  months, so the version moves from 0.121.0 to 1.0.0 to mark the application
  and its HTTP API as stable.
- This is not a breaking release: the configuration keys, database schema, data
  volume layout and API are unchanged, so an existing 0.121.x installation
  upgrades in place.
- Both package versions move to 1.0.0: the root `planner` version (exposed as
  the `VERSION` telemetry resource of `planner-server`) and the
  `planner-server` package.

## [0.121.0] - 2026-12-02

### Fixed

- Dashboard AI recommendations keep a task title containing `$` (`$&`, `$'`, `` $` ``, `$$`) literal: task links are injected with a replacer function instead of a string replacement, so the surrounding HTML is no longer duplicated or mangled.
- Rendered markdown only loads same-origin images (site-relative paths and the same-origin attachment endpoints); external and protocol-relative image sources are removed to prevent tracking pixels, while external links still open in a new tab.
- The runtime Docker image contains production dependencies only: the server devDependencies are pruned after the build, so build, lint and test tooling is no longer shipped.
- Web unit tests pin `Europe/Paris` through the Vitest configuration (the only pool-independent way) instead of setting `process.env.TZ` at module top, so they pass under any worker pool or host timezone.

### Changed

- `npm audit fix` refreshed in-range web build tooling (serialize-javascript, cross-spawn, terser, tar). The remaining `minimatch` advisory chain is tracked for an upstream Nuxt/Nitropack upgrade; `npm audit fix --force` (a Nuxt downgrade) is deliberately not applied.

## [0.120.0] - 2026-12-02

### Changed

- The direct task API now validates its fields on create and update: `title`
  (non-empty, ≤ 200 chars), `description` (≤ 50,000 chars), `priority`
  (`high`/`medium`/`low`), `dueDate` (strict `YYYY-MM-DD`, `null`/empty clears
  it) and `checklist` (≤ 25 items, each text ≤ 200 chars with a boolean `done`).
  Invalid input answers 400 and persists nothing, mirroring the bounds the
  dictation-convert path already applies.
- Task, note and task-template attachment uploads resolve their storage
  directory from the initialized `Config.DATA_DIR` instead of reading
  `process.env.DATA_DIR` in each route. Behavior is unchanged for env-based
  deployments and the config is now the single source of truth.
- Documented that `convertToPostgresPlaceholders` is not SQL-aware: SQL passed
  through it must not contain a literal `?`. Behavior unchanged.
- Cancelling a task now truncates the base title so appending the
  " [cancelled]" suffix keeps the result within the 200-character title cap.

## [0.119.0] - 2026-12-02

### Fixed

- The external STT path no longer reads the whole audio file into memory:
  dictation audio is streamed from disk as a multipart body (`fs.openAsBlob`
  + native `FormData`) and the same file is reused for the retry without the
  vocabulary prompt. Each request is capped at
  `max(DICTATION_MAX_UPLOAD_MB, DICTATION_IMPORT_MAX_MB)` (200 MB by default)
  with a 10 MB response cap, so a single request cannot exhaust memory.

## [0.118.0] - 2026-12-02

### Fixed

- Web Push delivery now resolves a subscription endpoint's hostname before every
  send and blocks it when any resolved address is private, loopback, link-local,
  multicast or reserved; the connection's own DNS lookup repeats the check, so a
  rebinding DNS answer cannot reach an internal service. Redirects are never
  followed (their target is re-validated) and each send has a 10 s socket
  timeout with a 15 s hard deadline.
- Subscribing now requires bounded, unpadded base64url `p256dh` (≤ 128 chars) and
  `auth` (≤ 64 chars) keys; oversized or malformed key material is rejected with
  400 instead of being stored.

## [0.117.0] - 2026-12-02

### Added

- `GET /api/users/me` reports the caller's `{id, name, role}` from either an
  interactive JWT session or an API key, without minting a token. API-key
  clients (such as the Planner LLM agent) can resolve their own identity again
  after 0.116.0 stopped `POST /api/users/session` from accepting an API key.

## [0.116.0] - 2026-12-01

### Fixed

- Moving a task or a note into another project now requires the **update**
  permission on the destination project (403 otherwise), matching creation and
  the dictation/template paths. Non-members still get 404 and archived
  destinations still get 400.
- `POST /api/users/session` no longer mints a JWT when the request is
  authenticated only with `x-api-key`: it only refreshes an interactive JWT
  session or performs a name/password login, so a long-lived API key can no
  longer be exchanged for a 30-day token.

## [0.115.2] - 2026-11-30

### Changed

- Dependency refresh for both applications: `@devopsplaybook.io/common-utils`
  2.13.1, `@devopsplaybook.io/otel-utils` 1.14.5,
  `@devopsplaybook.io/otel-utils-fastify` 1.11.4, `@fastify/compress` 9.3.1,
  `@fastify/multipart` 10.1.9, `@fastify/rate-limit` 11.3.0, oxlint 1.96.0 and
  the `@types/*` patches on the server; Nuxt 4.7.1, `marked` 18.4.0,
  `dompurify` 3.5.0, `eslint` 10.16.0, `typescript-eslint` 8.74.0,
  `vitest` 5.1.2, `@vue/test-utils` 2.6.0, `@vueuse/core` 15.1.0 and
  `@devopsplaybook.io/common-web` 0.16.3 on the web.
- **`@fastify/static` 10.1.11 → 11.0.0 (major)**: the only breaking change is
  that `dotfiles` now defaults to `ignore` (plus the 10.1.12 fix for
  CVE-2026-130811, where a denied dot-directory could still be listed). The
  generated PWA output contains no dot-prefixed file and the application serves
  no `/.well-known` path, so no option change is required; dotfile requests now
  fall through to the SPA not-found handler instead of being served.
- Docker build inputs: whisper.cpp `v1.9.5` → `v1.9.6` (ggml sync and CLI fixes
  only, the `whisper-cli` flags used by the server are unchanged); the
  `node:26-alpine` base images are already the latest Node 26 build.
- Refreshed the pinned `common-utils` PR Verify and Main Build workflows to
  commit `574a859`; `actions/checkout@v7.0.1` and `actions/setup-node@v7.1.0`
  are already the latest releases.

### Not upgraded

- `typescript` stays at `^6.0.3` in `planner-web`: `vue-tsc` depends on
  `@volar/typescript`, which requires `typescript <7` (7.0.2 drops the
  `typescript/lib/tsc` entry point), and `typescript-eslint` 8.74.0 requires
  `typescript <6.1.0`, so `npm run typecheck` and the lint config break on 7.
- `@vite-pwa/nuxt` stays at `^1.1.1`: v2 replaces workbox with `unplugin-pwa`
  and drops the `workbox.importScripts` option, which is how `sw-push.js` is
  added to the service worker for push and `share_target`. Moving to v2 needs
  the push service worker reworked, which is out of a dependency refresh.

## [0.115.1] - 2026-11-26

### Added

- Documented the `planner-server` service in a new `planner-server/README.md`:
  module layout, `config.json` keys and environment overrides, npm scripts and
  the test/coverage layout. Documentation only, no code change.

## [0.115.0] - 2026-11-26

### Changed

- Refreshed the pinned `common-utils` PR Verify and Main Build workflows to
  commit `7cdda8f`, which adds the shared registry Docker layer cache. No
  application code change; the next builds import the cached layers instead of
  recompiling whisper.cpp under emulated arm64.

## [0.114.0] - 2026-11-26

### Changed

- Adopted the shared PWA update prompt from
  `@devopsplaybook.io/common-web@0.16.0`: switched the service worker from
  `autoUpdate` to `prompt` mode (no more silent reload of open tabs) and added a
  dismissible Reload/Later banner driven by the build-manifest probe and
  `$pwa.needRefresh`. A new build is applied only on explicit user action; the
  offline shell, share target and push notifications are unchanged.

## [0.113.0] - 2026-11-25

### Changed

- Upgraded `@devopsplaybook.io/common-web` from the 0.14.0 beta to the stable
  `^0.14.0` release, adopting the themed login-with-code components.
- Embedded `LoginWithCodeCard` (login page) and `AuthorizeDeviceCard`
  (Settings → Profile) in their `plain` variant with matching heading levels,
  removing nested card chrome and the duplicated "Authorize a device" heading.
- Completed Planner's theme token bridge with `--color-surface-raised`,
  `--color-error` and `--space-base` aliases so the login-code UI follows the
  light, dark and system themes.
