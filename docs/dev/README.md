# Development

In order to start development on planner execute the following:

```bash
git clone https://github.com/devopsplaybook-io/planner
cd planner
./docs/dev/run-dev-env.sh
```

## Dependencies

`./docs/dev/run-dev-dependencies-rebuild.sh` refreshes the dependencies of
every package in the repository. By default it only installs from the existing
lockfile (`npm ci`, or `npm install` when there is no lockfile) and never
modifies `package.json` or deletes files. Destructive actions are opt-in:

```bash
./docs/dev/run-dev-dependencies-rebuild.sh                 # safe default
./docs/dev/run-dev-dependencies-rebuild.sh --update        # bump ranges with npm-check-updates -u
./docs/dev/run-dev-dependencies-rebuild.sh --reset         # delete node_modules + lockfile first
./docs/dev/run-dev-dependencies-rebuild.sh --audit-fix     # run npm audit fix (no --force)
```

Flags can be combined (for example `--reset --update`).

## Development proxy routing

In development, the Traefik reverse proxy in `planner-proxy/` (started by
`run-dev-env.sh`) listens on port **9008** and routes requests as follows:

| Path           | Service         | Port |
|----------------|-----------------|------|
| `/api/` prefix | planner-server  | 8080 |
| everything else | planner-web    | 3000 |

The rules are defined in `planner-proxy/traefik-rules.yml` and are evaluated
in the order they are written (most specific first): the API router is written
before the catch-all web router, and each router carries an explicit
`priority` that encodes this written order. Do not rely on Traefik's default
priority (rule length), which is unrelated to the order in the file.

`planner-proxy/start.sh` downloads the pinned Traefik release (v3.8.3, amd64 or
arm64 detected from the host, checksum-verified) on first use and skips the
download when `planner-proxy/bin/traefik` already exists (`--force` re-downloads
it). The proxy is only used in development — the production all-in-one container
serves the API and static web itself. Traefik watches the rules file
(`providers.file.watch=true`), so edits take effect without a restart.

## Embedded speech-to-text (dictation)

The server can transcribe dictations itself (`STT_MODE=embedded`, see the main
README) instead of calling an external STT API. The all-in-one container ships
everything needed; for development on the host you need:

- `ffmpeg` installed and available on the `PATH`.
- a `whisper-cli` binary (built from [whisper.cpp](https://github.com/ggml-org/whisper.cpp))
  at `planner-server/bin/whisper-cli`, or any location via `STT_EMBEDDED_BIN_PATH`.

The Whisper model is downloaded on first use into `DATA_DIR/stt-models/`.
