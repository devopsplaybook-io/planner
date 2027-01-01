# Planner - Agent Instructions

## Specifications

### Spec files are the source of truth

Specifications are defined in [docs/specs/](docs/specs/). Each spec file embeds its own implementation status using inline markers:

- `[x]` = Implemented
- `[~]` = Partially implemented
- `[ ]` = Not yet implemented
- `[NEEDS CLARIFICATION: ...]` = Ambiguity that needs user input before proceeding

When starting any development task, read all spec files first. Items marked `[ ]` are what needs to be built. Items marked `[x]` are already done. Items marked `[NEEDS CLARIFICATION]` signal incomplete requirements that need user input before proceeding.

### Development workflow

#### Before starting

1. Read all spec files in `docs/specs/`
2. Identify items marked `[ ]` — these are what needs to be built
3. Identify items marked `[~]` — these are partially implemented, check what remains
4. Identify any `[NEEDS CLARIFICATION: ...]` markers — flag these to the user before proceeding
5. Review items marked `[x]` for context on existing patterns

#### During implementation

1. Build features exactly matching spec requirements
2. For each ambiguity encountered, use `[NEEDS CLARIFICATION]` to flag it rather than guessing — never make assumptions about unspecified details
3. Follow existing patterns from what is already marked `[x]`

#### After implementation

1. Change `[ ]` to `[x]` (or `[~]` for partial implementation)
2. Update the "Last spec review" date in the footer to the current date
3. Run automated checks (tests, build, lint) — see Post-Change Validation for project-specific commands
4. Verify the implementation against the relevant spec file

### How the user signals spec changes

When the user edits a spec file (adds, removes, or modifies requirements), they leave new or changed items as `[ ]`. The agents see these markers and implement them automatically.

### Anti-patterns awareness

Be aware of these common SDD anti-patterns:

- **Specification Theater**: Specs must be living documents actively used in the workflow, not static documents no one references
- **Spec-Implementation Drift**: Always update markers immediately after implementation to keep specs and code aligned
- **Implementation Detail Leakage**: Specs focus on WHAT users need, not HOW to implement it — implementation details belong in implementation plans, not specs
- **Speculative Features**: Only implement what is specified; do not add "might need" features that complicate the codebase

## Project Structure

```
planner/
  planner-proxy/       # Traefik reverse proxy (routing, dev only)
  planner-server/      # Fastify API server (TypeScript)
    src/               # TypeScript source
    config.json        # Server configuration
  planner-web/         # Nuxt SPA frontend
  docs/
    dev/               # Development scripts
    deployments/       # Deployment examples
    specs/             # Application specifications (with inline [x]/[ ] status markers)
```

## Coding Conventions

### Server (`planner-server/`)

- **Language**: TypeScript
- **Framework**: Fastify
- **Database**: SQLite via `better-sqlite3` (with optional PostgreSQL support)
- **Libraries**: `@devopsplaybook.io/otel-utils`, `@devopsplaybook.io/otel-utils-fastify`, `@devopsplaybook.io/common-utils` (safe Fastify error handler)
- **Build**: `tsc` (compiles `src/` to `dist/`) + spec type-check (`tsc --noEmit`)
- **Dev mode**: `tsx watch` (hot-reload)
- **Tests**: Jest with `@swc/jest` (v8 coverage), files named `*.spec.ts` alongside source
- **Linting**: oxlint
- **Config**: Loaded from `config.json`, overridable via environment variables
- Follow the patterns established in similar projects (quality-dashboard, otel-light)

### Web (`planner-web/`)

- **Framework**: Nuxt 4 (SSR disabled, SPA mode)
- **State management**: Pinia stores in `stores/` directory
- **UI library**: `@picocss/pico` for base styling, `bootstrap-icons` for icons
- **Layout preference**: **CSS Grid is strongly preferred over Flexbox** for UI layout. Use `display: grid` with `grid-template-columns`, `grid-template-areas`, etc. for page layouts, card arrangements, form sections, and any multi-column/multi-row composition. Reserve `display: flex` for simple one-dimensional alignments (e.g., centering content, inline button rows, single-axis item lists with `align-items`/`justify-content`).
- **PWA**: Enabled via `@vite-pwa/nuxt`, manifest configured in `nuxt.config.ts`
- **API calls**: Axios for HTTP requests to the backend API
- **Generating**: `nuxt generate` produces static output in `.output/public/`

### Proxy (`planner-proxy/`)

- **Traefik v3.8.3** for local development reverse proxy (downloaded on demand and checksum-verified by `planner-proxy/start.sh`)
- Routes: web UI on port 3000, API on port 8080, proxy listens on port 9008
- Only used in development; production uses the all-in-one container

### Docker

- Multi-stage build: builder stage compiles server + generates web, runtime stage uses `node:26-alpine`
- Single container serves both API and static web files (`dist/App.js` serves the API and the generated `web/` directory)
- The runtime runs as the non-root `node` user (UID/GID 1000); `/data` must be writable by that user (existing root-owned data needs `chown -R 1000:1000`)
- The runtime image defines a `HEALTHCHECK` against `http://127.0.0.1:8080/api/status`

### Pinned images and dependencies

Image references and CI inputs are pinned and bumped deliberately:

- **Dockerfile**: both stages use the `node:26-alpine` digest (`docker buildx imagetools inspect node:26-alpine` to resolve a new one); whisper.cpp is pinned by `WHISPER_CPP_VERSION` and the `WHISPER_CPP_COMMIT` assertion, so update both together.
- **App image tag**: `docs/deployments/docker-compose/planner/docker-compose.yaml` and `docs/deployments/kubernetes/planner/kustomization.yaml` pin the application version (root `package.json`); bump them with the version.
- **CI**: the PostgreSQL service image is pinned by digest, GitHub Actions are pinned by commit SHA with a `# vX.Y.Z` comment, and the kubeconform tarball is verified against its SHA-256 checksum in `.github/workflows/helm-chart.yml`. `planner-proxy/start.sh` pins the Traefik release and checksums per architecture.

## Session policy

Planner follows the standard
[session policy](https://github.com/devopsplaybook-io/common-utils/blob/main/docs/auth-session-policy.md):
30-day sliding validity (`JWT_VALIDITY_DURATION`, literal `2592000`) with a
90-day absolute cap (`JWT_SESSION_MAX_DURATION`, default `7776000`, clamped to
never be below the validity). `AuthGenerateJWT(user, sessionStartedAt?)` embeds
the numeric `sessionStartedAt` claim in the JWT and signs
`exp = min(now + JWT_VALIDITY_DURATION, sessionStartedAt + JWT_SESSION_MAX_DURATION)`;
`jwtDecodeCached` rejects tokens past `sessionStartedAt + JWT_SESSION_MAX_DURATION`.
Every renewal through `POST /api/users/session` passes the session's original
`sessionStartedAt`, so refreshing cannot extend a session past the cap. Legacy
tokens without the claim stay valid until their current expiry and acquire the
claim on first renewal. Keep the effective values in sync with the literal
assertions in `Config.spec.ts`. This server does not use `ConfigBase`, so the
common-utils `addConfigField` pitfall does not apply.

Known limitation: revocation (`tokenVersion`, role/password changes, logout)
relies on a per-process user cache with a 30 s TTL (`AUTH_USER_CACHE_TTL_MS`),
so across multiple replicas a revoked credential can remain accepted for up to
that cache TTL on another process.

API-key clients (agents, scripts) resolve their identity through the read-only
`GET /api/users/me`, which accepts either credential and never mints a token.
API-key management endpoints (`POST`/`DELETE` own key and admin
`POST`/`DELETE /:id/api-key`) accept interactive JWT sessions only; API keys
get `403`.

## CI/CD

GitHub Actions workflows are defined in `.github/workflows/`, reusing shared workflows from `devopsplaybook-io/common-utils`:

- **`main-build.yml`**: On push to `main`. Runs `npm run build`, `npm run lint`, `npm run test` on `planner-server` and `planner-web`, then builds & pushes multi-arch Docker image to Docker Hub.
- **`pr-check.yml`**: On PR to `main`. Runs `npm run build`, `npm run lint`, `npm run test` on `planner-server` and `planner-web`, then builds & pushes the immutable `beta-pr-<number>` Docker image and also moves the shared `beta` tag to that PR build, so deployments tracking `beta` preview PR changes.
- **`helm-chart.yml`**: On PR to `main` and push to `main` when `charts/planner/**` or the workflow changes. Runs `helm lint` (default, postgres, agent), `helm dependency build`, `helm package`, `helm template` (default, postgres, full, agent, network policy) with resource/RBAC/PDB/NetworkPolicy assertions, and validates the rendered manifests with kubeconform.
- **`postgres-migration-tests.yml`**: On PR to `main` and push to `main`. Replays the complete PostgreSQL migration chain (fresh install + upgrade from a pre-task-template schema) against a `postgres:16-alpine` service container.

Secrets required in GitHub repository:

- `DOCKER_HUB_USERNAME` - Docker Hub username
- `DOCKER_HUB_ACCESS_TOKEN` - Docker Hub access token
- `QUALITY_DASHBOARD_URL` - Quality Dashboard URL (optional)
- `QUALITY_DASHBOARD_TOKEN` - Quality Dashboard token (optional)

## Post-Change Validation

Refer to the **After implementation** workflow above for the standard validation sequence. The project-specific commands for running checks are:

- **Server update**: Run `npm run test`, `npm run build`, and `npm run lint` in `planner-server/`. Also update unit tests: remove unused tests and add new coverage for new code. When touching `sql/postgres/` or `src/DbMigrations.ts`, also run `npm run test:postgres` against a local PostgreSQL 16 (or rely on the `postgres-migration-tests.yml` workflow).
- **Web update**: Run `npm run test` (Nuxt type-check + Vitest), `npm run lint` and `npm run build` (or `npm run generate`) in `planner-web/`
