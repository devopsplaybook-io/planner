# Technologies

## Server Side

- [x] **Runtime**: Node.js
- [x] **Framework**: Fastify (HTTP API)
- [x] **Database**: SQLite (default), with optional PostgreSQL support
- [x] **Language**: TypeScript
- [x] **Build**: tsc (TypeScript compiler) + spec type-check (tsc --noEmit)
- [x] **Dev mode**: tsx watch (hot-reload)
- [x] **Tests**: Jest with @swc/jest (v8 coverage)
- [x] **Linting**: oxlint

### Libraries

- [x] [@devopsplaybook.io/otel-utils](https://github.com/devopsplaybook-io/otel-utils)
  - Shared OpenTelemetry tracer and logger used across devopsplaybook projects
- [x] [@devopsplaybook.io/otel-utils-fastify](https://github.com/devopsplaybook-io/otel-utils-fastify)
  - OpenTelemetry integration for Fastify (hooks registered in `App.ts`, inert without `OPENTELEMETRY_COLLECTOR_*`)
- [x] [@devopsplaybook.io/common-utils](https://github.com/devopsplaybook-io/common-utils)
  - Shared utilities; `FastifyErrorHandlerRegister` is registered in `App.ts` so 5xx responses never expose internal error codes or messages

### Error responses

- [x] Unexpected server errors (5xx) answer with the generic status label only: the thrown message and `code` (e.g. `SQLITE_READONLY`) are logged server-side and never sent to clients
- [x] Client errors (4xx) keep their message and code so validation and plugin errors stay actionable

### Attachments

- [x] Notes and Tasks can contain attachments
- [x] There is a maximum size for attachments, configured in megabytes via `ATTACHMENT_MAX_SIZE` (default: 10 MB)
- [x] An upload above the configured maximum is rejected with 413; the partial file is removed and no attachment row is stored. A file exactly at the maximum is accepted
- [x] The actual attachment blob is stored on disk and not in the DB. The DB only contains the required metadata

### Configuration and secrets

- [x] `JWT_KEY` is mandatory outside `DEV_MODE`: startup fails with a clear error when it is missing, empty, whitespace-only or the public placeholder `dev`
- [x] In `DEV_MODE` a missing key is replaced by a generated, per-process strong key (stable across configuration reloads), so tokens can always be signed; an explicitly configured key is kept
- [x] `TRUST_PROXY` configures Fastify's `trustProxy` (default `loopback,linklocal,uniquelocal`; accepts `true`/`false` or comma-separated trusted proxies/subnets) so `req.ip` reflects the real client behind an ingress or reverse proxy for rate limiters and audit events. Set `TRUST_PROXY=false` when the server is directly exposed so `X-Forwarded-For` cannot be spoofed.
- [x] Runtime configuration reload is atomic: the new config file is parsed, clamped and validated (including `JWT_KEY`) into a snapshot before being published in one assignment; a failing reload keeps the previous configuration. Startup-only settings (port, `TRUST_PROXY`, multipart size, CORS, database/data directories, `DEV_MODE`, every `LOGIN_CODE_*` and the registration-captured `RATE_LIMIT_*` route maxima) log a warning when changed during a reload and require a restart.
- [x] The login-code poll endpoint has a per-client-IP limit (`LOGIN_CODE_RATE_LIMIT_POLL_IP_MAX`, default 120/60 s) on top of the library's per-request-token limit, so rotating request tokens cannot bypass throttling.

### Security headers

- [x] HTML (SPA) responses carry a Content-Security-Policy: `default-src 'self'`, same-origin scripts plus the SHA-256 hashes of every inline `<script>` found in the generated HTML at startup (import maps included, JSON blocks excluded), `wasm-unsafe-eval` for pdf.js, `style-src 'self' 'unsafe-inline'` (Nuxt/Vue inline styles and dynamic style bindings, PicoCSS; hashes/nonces cannot cover them without rewriting the web app), `img-src 'self' data: blob:` (same-origin/data/blob only; remote `https:` images dropped because web markdown already restricts images to same-origin via its DOMPurify hook), `object-src 'none'`, `base-uri 'self'` and `frame-ancestors 'none'`. If the web root is absent at startup, the inline-script hash scan is retried on the first HTML response.
- [x] Every response carries `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY` and `Strict-Transport-Security: max-age=31536000; includeSubDomains` unless the route already set them
- [x] The CSP is applied to `text/html` responses only and never replaces a route's own policy: attachment downloads keep their `sandbox` CSP and inline PDFs keep their exact `application/pdf` content type without sandbox

## Web Side

- [x] **Framework**: Nuxt (SPA mode, SSR disabled)
- [x] **Language**: Vue 3 / TypeScript
- [x] **State management**: Pinia
- [x] **UI**: @picocss/pico, bootstrap-icons
- [x] **PWA**: @vite-pwa/nuxt
- [x] **HTTP client**: Axios
- [x] **Design Language**: CSS custom properties for spacing, radius, transitions, and standardized component classes (.card, .section-header, .actions)
- [x] **Preferred Theme**: Light/dark theme toggle with system preference detection; choice saved to localStorage
- [x] **CSS Variables**: Standardized CSS custom properties (--space-_, --radius-_, --transition-\*) defined in assets/css/main.css

### Attachments

- [x] Attachments can be downloaded from Tasks and Notes
- [x] Only users with permission to view the Note or Task can download the attachment
- [x] If the attachment is a picture, it is displayed in the UI. The max width should be the width of the viewport
- [x] Inline previews (image / PDF / audio) load lazily when their row becomes visible and are capped at 5 MB per file: the fetch aborts once the downloaded size exceeds the cap (final `blob.size` re-check) and larger files show a hint with the download link instead
- [x] A shared attachment-viewer registry (file extension → viewer kind: image / pdf / audio / none) and a shared fullscreen viewer component decide how each attachment renders in the task and note dialogs; new viewer types are added in one place
- [x] PDF attachments render inline through the bundled pdf.js renderer (pages drawn on canvas fit to the viewer width, scrollable): the browser's built-in PDF viewer cannot render PDFs inside iframes on mobile Chromium, so it is not an option; the pdf.js library and worker are lazy-loaded on first use. Inline PDF responses keep nosniff + the exact application/pdf content type and omit the sandbox CSP

_Implementation: [x]=Done [~]=Partial [ ]=Not Started | Last spec review: 2027-01-01_
