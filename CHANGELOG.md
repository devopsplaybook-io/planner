# Changelog

All notable changes to this project are documented here.

This project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
