# Planner Helm chart

Helm chart for [Planner](https://github.com/devopsplaybook-io/planner) — a task
and project management application served by a single all-in-one container
(Fastify API + pre-generated Nuxt SPA). The container listens on `0.0.0.0:8080`,
exposes a health endpoint at `GET /api/status` and runs as the non-root
`node` user (UID/GID 1000). A persistent `/data` volume is required.

This chart covers the **core Planner application** and can optionally deploy
the [Planner LLM Agent](#planner-llm-agent-optional-subchart) as a vendored
subchart. The agent is **disabled by default**.

## Distribution

This is a **Git-sourced chart**: consume it directly from this repository. It is
not published to any chart repository or registry (no OCI, no GitHub Pages, no
Artifact Hub). There is nothing to `helm repo add`; point Helm (or Flux) at the
repository and the `charts/planner` directory.

## Installing

### Plain Helm

```bash
# 1. Create the Secret with the mandatory JWT signing key
kubectl create namespace planner
kubectl -n planner create secret generic planner-secrets \
  --from-literal=JWT_KEY="$(openssl rand -hex 32)"

# 2. Install from a clone of the repository
git clone https://github.com/devopsplaybook-io/planner
helm install planner ./planner/charts/planner --namespace planner
```

With release name `planner`, the resources are named like the Kustomize example
in `docs/deployments/kubernetes/planner` (`planner` Deployment/Service/PVC,
`planner-config` ConfigMap, `planner-secrets` Secret), which makes it easy to
adopt the chart over an existing install.

### Flux (GitRepository + HelmRelease)

```yaml
apiVersion: source.toolkit.fluxcd.io/v1
kind: GitRepository
metadata:
  name: planner
  namespace: flux-system
spec:
  interval: 1h
  url: https://github.com/devopsplaybook-io/planner
  ref:
    branch: main
---
apiVersion: helm.toolkit.fluxcd.io/v2
kind: HelmRelease
metadata:
  name: planner
  namespace: planner
spec:
  interval: 1h
  chart:
    spec:
      chart: ./charts/planner
      sourceRef:
        kind: GitRepository
        name: planner
        namespace: flux-system
      interval: 1h
  values:
    existingSecret:
      name: planner-secrets
```

## Required Secret

The chart **never** templates secret values from `values.yaml`. All secrets are
read from an existing Kubernetes Secret through `existingSecret`:

| Key | Value | Required | Purpose |
| --- | --- | --- | --- |
| `existingSecret.name` | Secret name | No (defaults to `<release>-secrets`) | Secret holding runtime secrets |
| `existingSecret.keys.jwtKey` | Secret key name | No (default `JWT_KEY`) | **Required.** Strong private JWT signing key |
| `existingSecret.keys.llmApiKey` | Secret key name | No (default `LLM_API_KEY`) | Optional LLM API key (recommendations/improve) |
| `existingSecret.keys.sttApiKey` | Secret key name | No (default `STT_API_KEY`) | Optional speech-to-text API key (hosted dictation) |

`JWT_KEY` is mandatory: the server refuses to start when it is empty or `"dev"`.
Generate one with:

```bash
openssl rand -hex 32
```

The `LLM_API_KEY` and `STT_API_KEY` references are `optional: true`, so the pod
starts even when those keys are absent. The Secret must exist before the pod
starts; otherwise the container fails fast on the missing `JWT_KEY`.

See [Upgrade and rollout notes](#upgrade-and-rollout-notes) for what rotating
`JWT_KEY` implies.

## Database: SQLite or PostgreSQL

Planner does not bundle a database. The chart provisions none.

- **SQLite (default)** — `database.type: sqlite`. The database lives in
  `/data/database.db` on the persistent volume (WAL mode). Nothing else to
  configure.
- **PostgreSQL** — `database.type: postgres`. Provide the connection settings
  and read the password from an existing Secret:

  ```yaml
  database:
    type: postgres
    postgres:
      host: postgres.database.svc.cluster.local
      port: 5432
      user: planner
      database: planner
      passwordSecret:
        name: planner-postgres
        key: password
  ```

  The chart renders `DATABASE_TYPE`, `DATABASE_POSTGRES_HOST`,
  `DATABASE_POSTGRES_PORT`, `DATABASE_POSTGRES_USER`,
  `DATABASE_POSTGRES_DATABASE` and `DATABASE_POSTGRES_PASSWORD`. Provision the
  database (and a user able to create schema objects) beforehand: the
  application runs its migrations on startup.

## Configuration

Non-secret settings can be applied in two ways:

1. **`config` values map** — rendered into a `config.json` ConfigMap and mounted
   at `/opt/app/planner/config.json` (via `subPath`, as the Kustomize example
   does). Keys are the application's configuration keys:

   ```yaml
   config:
     CORS_POLICY_ORIGIN: "https://planner.example.com"
     DICTATION_ENABLED: "true"
   ```

   Never put secrets in `config` — it is a plain ConfigMap.

2. **`extraEnv` / `extraEnvFrom`** — arbitrary environment variables, which take
   precedence over `config.json`. Use `extraEnvFrom` to bulk-import a Secret or
   ConfigMap.

### Trusted proxy (`TRUST_PROXY`)

The server's Fastify `trustProxy` defaults to `loopback,linklocal,uniquelocal`,
which honors `X-Forwarded-For` from loopback and in-cluster proxies/ingresses
(the usual Kubernetes topology). Configure it either through the `config` map
or as an environment variable, for example when Planner is exposed directly and
must ignore forwarded headers:

```yaml
config:
  TRUST_PROXY: "false"
# or:
extraEnv:
  - name: TRUST_PROXY
    value: "false"
```

`TRUST_PROXY` is startup-only: changing it requires a pod restart (a `config`
change already rolls the pod via the config checksum annotation).

## Values

| Key | Type | Default | Description |
| --- | --- | --- | --- |
| `replicaCount` | int | `1` | Number of replicas. Planner assumes a single replica. |
| `revisionHistoryLimit` | int | `1` | Old ReplicaSets kept for rollback. |
| `image.repository` | string | `devopsplaybookio/planner` | Container image repository. |
| `image.tag` | string | `""` | Image tag; defaults to the chart `appVersion`. Never `latest`. |
| `image.pullPolicy` | string | `IfNotPresent` | Image pull policy. |
| `imagePullSecrets` | list | `[]` | Pod-level image pull secrets. |
| `nameOverride` | string | `""` | Override the chart name in resource names. |
| `fullnameOverride` | string | `""` | Override the full release name in resource names. |
| `serviceAccount.create` | bool | `false` | Create a dedicated ServiceAccount. |
| `serviceAccount.name` | string | `""` | ServiceAccount name (defaults to fullname/`default`). |
| `serviceAccount.annotations` | object | `{}` | ServiceAccount annotations. |
| `podAnnotations` | object | `{}` | Extra pod annotations. |
| `podLabels` | object | `{}` | Extra pod labels. |
| `automountServiceAccountToken` | bool | `false` | Mount an API token into the pod. |
| `terminationGracePeriodSeconds` | int | `30` | Pod termination grace period (SIGTERM stops STT children, closes Fastify and the DB; 10 s force-exit timer). |
| `podSecurityContext` | object | see below | Pod security context (`runAsNonRoot`, UID/GID/fsGroup 1000). |
| `securityContext` | object | see below | Container security context (hardened). |
| `timezone` | string | `UTC` | `TZ` for the server (IANA name). |
| `existingSecret.name` | string | `""` | Existing Secret name (defaults to `<fullname>-secrets`). |
| `existingSecret.keys.jwtKey` | string | `JWT_KEY` | Secret key for the JWT signing key. |
| `existingSecret.keys.llmApiKey` | string | `LLM_API_KEY` | Secret key for the LLM API key (optional). |
| `existingSecret.keys.sttApiKey` | string | `STT_API_KEY` | Secret key for the STT API key (optional). |
| `config` | object | `{}` | Non-secret `config.json` contents. |
| `database.type` | string | `sqlite` | `sqlite` or `postgres`. |
| `database.postgres.host` | string | `""` | PostgreSQL host (required with `postgres`). |
| `database.postgres.port` | int | `5432` | PostgreSQL port. |
| `database.postgres.user` | string | `planner` | PostgreSQL user. |
| `database.postgres.database` | string | `planner` | PostgreSQL database name. |
| `database.postgres.passwordSecret.name` | string | `""` | Secret holding the password (required with `postgres`). |
| `database.postgres.passwordSecret.key` | string | `DATABASE_POSTGRES_PASSWORD` | Password Secret key. |
| `persistence.enabled` | bool | `true` | Create a PVC for `/data`. |
| `persistence.size` | string | `10Gi` | Requested storage size. |
| `persistence.storageClass` | string | `""` | StorageClass (empty = cluster default). |
| `persistence.accessModes` | list | `[ReadWriteOnce]` | PVC access modes. |
| `persistence.existingClaim` | string | `""` | Use an existing PVC instead of creating one. |
| `persistence.emptyDir` | object | `{}` | `emptyDir` used only when `persistence.enabled=false`. |
| `service.type` | string | `ClusterIP` | Service type. |
| `service.port` | int | `8080` | Service port. |
| `service.annotations` | object | `{}` | Service annotations. |
| `ingress.enabled` | bool | `false` | Create an Ingress. |
| `ingress.className` | string | `""` | Ingress class name. |
| `ingress.annotations` | object | `{}` | Ingress annotations. |
| `ingress.hosts` | list | `[planner.local]` | Ingress hosts and paths. |
| `ingress.tls` | list | `[]` | Ingress TLS entries. |
| `resources` | object | requests `250m`/`512Mi`, limits `2`/`2Gi` | Container resources, sized for the embedded whisper.cpp STT engine. |
| `startupProbe` | object | enabled on `/api/status` | Startup probe. |
| `readinessProbe` | object | enabled on `/api/status` | Readiness probe. |
| `livenessProbe` | object | enabled on `/api/status` | Liveness probe. |
| `strategy.type` | string | `Recreate` | Deployment strategy. |
| `nodeSelector` | object | `{}` | Pod node selector. |
| `tolerations` | list | `[]` | Pod tolerations. |
| `affinity` | object | `{}` | Pod affinity. |
| `extraEnv` | list | `[]` | Extra environment variables. |
| `extraEnvFrom` | list | `[]` | Extra `envFrom` sources. |
| `extraContainers` | list | `[]` | Extra sidecar containers. |
| `extraInitContainers` | list | `[]` | Extra init containers. |
| `extraVolumes` | list | `[]` | Extra volumes. |
| `extraVolumeMounts` | list | `[]` | Extra volume mounts. |
| `networkPolicy.enabled` | bool | `false` | Create a NetworkPolicy (GitOps owns policies). |
| `networkPolicy.ingress` | list | `[]` | NetworkPolicy ingress rules (empty list denies all ingress). |
| `networkPolicy.egress` | list | `[]` | NetworkPolicy egress rules (empty list denies all egress). |
| `podDisruptionBudget.enabled` | bool | `false` | Create a PodDisruptionBudget (rendered only when `replicaCount > 1`). |
| `podDisruptionBudget.minAvailable` | int | `1` | PDB `minAvailable` (ignored when `replicaCount` is 1). |

Default security contexts:

```yaml
podSecurityContext:
  runAsNonRoot: true
  runAsUser: 1000
  runAsGroup: 1000
  fsGroup: 1000
  fsGroupChangePolicy: OnRootMismatch
securityContext:
  allowPrivilegeEscalation: false
  capabilities:
    drop: [ALL]
  seccompProfile:
    type: RuntimeDefault
```

## Probes

The container is probed through its unauthenticated health endpoint
`GET /api/status`, which only answers once the server is initialized (database
migrations included):

- **startup** — up to `30 × 5s` (150s) for the first successful response;
- **readiness** — every 10s after 5s;
- **liveness** — every 20s after 15s.

Each probe is individually configurable (`enabled`, `path`,
`initialDelaySeconds`, `periodSeconds`, `timeoutSeconds`, `failureThreshold`).

## Persistence

`/data` stores attachments, dictation audio, whisper models
(`/data/stt-models`), generated VAPID keys and the SQLite database. Keep it on a
persistent volume in production.

- By default the chart creates a `10Gi` `ReadWriteOnce` PVC named after the
  release and mounts it at `/data`.
- Set `persistence.existingClaim` to reuse a pre-existing PVC (still mounted at
  `/data`).
- The volume must be writable by UID/GID **1000**; the pod runs with
  `fsGroup: 1000` so a freshly provisioned volume is made writable. Data
  created by a previous root-owned deployment may need a one-off
  `chown -R 1000:1000`.

Because of the single `ReadWriteOnce` volume, the default strategy is
`Recreate`: a new pod cannot start until the old one has released the volume
(see below).

## Ingress

Disabled by default (the Service is `ClusterIP`). To expose it:

```yaml
ingress:
  enabled: true
  className: nginx
  hosts:
    - host: planner.example.com
      paths:
        - path: /
          pathType: Prefix
  tls:
    - secretName: planner-tls
      hosts:
        - planner.example.com
```

## Extras

- `extraEnv` / `extraEnvFrom` — additional environment configuration.
- `extraInitContainers` / `extraContainers` — init containers and sidecars.
- `extraVolumes` / `extraVolumeMounts` — additional volumes and mounts.
- `nodeSelector`, `tolerations`, `affinity`, pod-level `imagePullSecrets`.

## ServiceAccount

Disabled by default; the pod uses the namespace `default` ServiceAccount and
never automounts an API token (`automountServiceAccountToken: false`). Set
`serviceAccount.create: true` to create a dedicated one, with optional
annotations (e.g. workload identity).

## NetworkPolicy and PodDisruptionBudget

Both are **disabled by default**. In the reference deployment the GitOps
repository owns NetworkPolicies, so the chart only ships an optional template.
When `networkPolicy.enabled: true`, the policy always selects both `Ingress`
and `Egress` and always renders both rule lists. An empty `ingress` or `egress`
list is rendered as an empty rule list, which denies all traffic in that
direction (Kubernetes empty-rules semantics, the safe default); supply rules
to open traffic.

The PodDisruptionBudget is rendered **only when `replicaCount > 1`**: with a
single replica a `minAvailable: 1` PDB would block node drains indefinitely.
Raise `replicaCount` (PostgreSQL only) if you need a PDB.

## Upgrade and rollout notes

- Upgrade in place with `helm upgrade --install planner ./charts/planner -n planner -f my-values.yaml`.
- **Brief downtime on change**: `strategy.type: Recreate` (single `ReadWriteOnce`
  volume) stops the old pod before starting the new one. Set
  `strategy.type: RollingUpdate` only if your storage supports
  multi-attach — not recommended.
- **Config changes roll the pod**: the pod template carries a
  `checksum/config` annotation over the rendered `config.json` ConfigMap.
  A `subPath` mount does not hot-reload, so a change rolls the Deployment to
  pick it up.
- **Secret rotation**: changing `JWT_KEY` and restarting the pod invalidates all
  user sessions (everyone must sign in again). API keys are unaffected.
- `helm rollback` restores the previous release and its rendered resources.

### Adopting the chart over an existing Kustomize install

With release name `planner`, the chart's resource names match the Kustomize
example, so data and secrets carry over:

1. Keep the existing PVC `planner` and Secret `planner-secrets`.
2. Make sure the signing key is stored under the `JWT_KEY` key. The current
   Kustomize base expects `JWT_KEY`, matching the chart default
   (`existingSecret.keys.jwtKey: JWT_KEY`). If your Secret still uses the old
   `jwtKey` key, patch/rename it to `JWT_KEY` (and remove `jwtKey`), or set
   `existingSecret.keys.jwtKey: jwtKey` when installing the chart.
3. Stop/delete the Kustomize-managed Deployment, Service and ConfigMap.
4. `helm install planner ./charts/planner -n planner` (or set
   `persistence.existingClaim: planner` and `existingSecret.name: planner-secrets`
   explicitly).

### Chart and application versions

The chart `version` is independent of the application version. Chart
`appVersion` tracks the application version in the repository's root
`package.json`, and `image.tag` defaults to it. Adding or updating the chart
does not itself bump the application version.

## Planner LLM Agent (optional subchart)

The [Planner LLM Agent](https://github.com/devopsplaybook-io/planner-llm-agent)
is an autonomous task worker: it polls Planner for assigned tasks and runs a
coding-agent CLI to execute them. It is bundled here as a **vendored subchart**
(`charts/planner/charts/planner-llm-agent/`, committed, no remote `repository:`)
so the parent chart builds and installs offline from a Git checkout.

The agent is **disabled by default** (`planner-llm-agent.enabled: false`); when
disabled it renders **zero** resources (no Deployment, PVC, ConfigMap,
ServiceAccount or RBAC). Enabling it before its Planner user and API key exist
makes the pod crash-loop — follow the two-phase runbook below.

### Security and trust model

**The agent is designed to run trusted tasks with broad credentials, not to
sandbox untrusted work.** Anyone able to create or assign a task to the agent's
Planner user (`AGENT_NAME`) can execute arbitrary commands in the agent
container with the agent's credentials, and read every secret injected into it
(`PLANNER_API_KEY`, the Git/GitHub tokens, the SSH/GPG keys and the CLI API
keys). Operate it accordingly:

- use a dedicated Planner user and restrict its projects, visibility and
  assignee list;
- treat every task author as trusted as the agent itself;
- restrict network egress (the GitOps repository owns NetworkPolicies);
- run **one** agent per container and never scale it (single identity, single
  `ReadWriteOnce` volume);
- prefer a minimal ClusterRole over `cluster-admin` (see [RBAC](#rbac)).

### Two-phase runbook

**Phase 1 — install with the agent disabled.**

```bash
# Install/upgrade the core chart with the agent disabled (the default).
helm upgrade --install planner ./charts/planner -n planner -f my-values.yaml
```

Then, in Planner **Admin → Users**, create the user the agent authenticates as
(`AGENT_NAME`, default `planner-llm-agent`) and generate its API key. Create the
Secret holding the API key (and any optional Git/GitHub/CLI credentials) in the
release namespace:

```bash
kubectl -n planner create secret generic planner-llm-agent \
  --from-literal=PLANNER_API_KEY="<api key from Planner>" \
  --from-literal=GITHUB_TOKEN="<optional>" \
  --from-literal=QODER_PERSONAL_ACCESS_TOKEN="<optional>" \
  # ... QODER/ANTHROPIC/OPENAI/GEMINI keys, GIT_SSH_PRIVATE_KEY, ...
```

Create the actions file, either as a pre-created ConfigMap (for example the
current production `planner-llm-agent-config`) or inline via `actions.yaml`
(see [Actions configuration](#actions-configuration)).

**Phase 2 — enable the agent.**

```bash
helm upgrade planner ./charts/planner -n planner -f my-values.yaml \
  --set planner-llm-agent.enabled=true
```

The pod starts once it can authenticate with Planner; the heartbeat probes gate
the rollout, so readiness only flips when the agent is actually polling.

### Actions configuration

The agent reads its actions YAML from `agent.actionsFile`
(`AGENT_ACTIONS_FILE`, default `/etc/planner/llm-agent.yaml`). Two modes:

- `actions.existingConfigMap` — reuse a pre-created ConfigMap (it must contain
  `actions.configMapKey` and live in the release namespace). Takes precedence
  over an inline file.
- `actions.yaml` — inline actions YAML rendered into a ConfigMap named
  `<fullname>-actions`. Required when `existingConfigMap` is empty.

The ConfigMap is mounted **as a directory** at `dir(agent.actionsFile)`
(`/etc/planner`), **not** via `subPath`: Kubernetes only propagates ConfigMap
updates to directory-mounted volumes, so the agent hot-reloads an edited actions
file without a restart. `actions.configMapKey` must equal the basename of
`agent.actionsFile`.

### RBAC

**Disabled by default.** When `rbac.create: true` the subchart requires
`serviceAccount.create: true` and fails the render otherwise: it never binds
the namespace `default` ServiceAccount to the ClusterRole. It creates a
`ClusterRoleBinding` (named `<fullname>-<release-namespace>`, e.g.
`planner-planner-llm-agent-planner`, so releases in different namespaces do
not collide) binding `rbac.clusterRole` (default `cluster-admin`) to the
created agent ServiceAccount, and forces `automountServiceAccountToken: true`
so `kubectl` works.

**Upgrade note:** the ClusterRoleBinding name now includes the namespace. When
upgrading an RBAC-enabled release from an earlier chart version, verify the old
`<fullname>` ClusterRoleBinding was left behind and delete it manually
(`kubectl delete clusterrolebinding <old-name>`) so no stale cluster-admin
binding remains.

> **WARNING:** with the default `cluster-admin`, every task — and therefore every
> task author — gets full control of the cluster. Enable RBAC only for a
> trusted, single-tenant agent, and prefer a **minimal ClusterRole** limited to
> the resources and namespaces the agent actually manages. Keep it disabled
> whenever the agent does not run `kubectl`.

### Values

| Key | Type | Default | Description |
| --- | --- | --- | --- |
| `planner-llm-agent.enabled` | bool | `false` | Deploy the agent. Enable only after phase 1. |
| `planner-llm-agent.image.repository` | string | `devopsplaybookio/planner-llm-agent` | Agent image repository. |
| `planner-llm-agent.image.tag` | string | `""` | Image tag; defaults to the subchart `appVersion` (`0.47.0`). Never `latest`. |
| `planner-llm-agent.image.pullPolicy` | string | `IfNotPresent` | Image pull policy. |
| `planner-llm-agent.imagePullSecrets` | list | `[]` | Pod image pull secrets. |
| `planner-llm-agent.nameOverride` | string | `""` | Override the chart name in resource names. |
| `planner-llm-agent.fullnameOverride` | string | `""` | Override the full release name in resource names. |
| `planner-llm-agent.replicaCount` | int | `1` | Replicas. Do not scale (single identity/RWO volume). |
| `planner-llm-agent.revisionHistoryLimit` | int | `1` | Old ReplicaSets kept for rollback. |
| `planner-llm-agent.planner.url` | string | `""` | Planner API URL. Empty renders `http://<release>[-planner]:8080`. |
| `planner-llm-agent.planner.apiKeySecret.name` | string | `""` | Secret with `PLANNER_API_KEY` (falls back to `existingSecret.name`). |
| `planner-llm-agent.planner.apiKeySecret.key` | string | `PLANNER_API_KEY` | Secret key of the API key. |
| `planner-llm-agent.existingSecret.name` | string | `""` | Secret with optional credentials (defaults to the API key Secret). |
| `planner-llm-agent.existingSecret.keys.*` | string | see `values.yaml` | Secret key names for the optional credentials. |
| `planner-llm-agent.agent.name` | string | `planner-llm-agent` | `AGENT_NAME`: the Planner user it authenticates as. |
| `planner-llm-agent.agent.actionsFile` | string | `/etc/planner/llm-agent.yaml` | `AGENT_ACTIONS_FILE`. |
| `planner-llm-agent.agent.configRepository` | string | `""` | Optional `AGENT_CONFIG_REPOSITORY`. |
| `planner-llm-agent.agent.configFolder` | string | `""` | Optional `AGENT_CONFIG_FOLDER`. |
| `planner-llm-agent.actions.existingConfigMap` | string | `""` | Reuse a pre-created actions ConfigMap. |
| `planner-llm-agent.actions.configMapKey` | string | `llm-agent.yaml` | ConfigMap key (basename of `agent.actionsFile`). |
| `planner-llm-agent.actions.yaml` | string | `""` | Inline actions YAML rendered into a ConfigMap. |
| `planner-llm-agent.podAnnotations` | object | `{}` | Extra pod annotations. |
| `planner-llm-agent.podLabels` | object | `{}` | Extra pod labels. |
| `planner-llm-agent.podSecurityContext` | object | UID/GID/fsGroup `10001` | Pod security context. |
| `planner-llm-agent.securityContext` | object | hardened | Container security context (drop ALL, seccomp). |
| `planner-llm-agent.terminationGracePeriodSeconds` | int | `30` | SIGTERM grace for running task CLIs. |
| `planner-llm-agent.startupProbe` | object | enabled, 10s/60 | Waits for the first `/data/heartbeat`. |
| `planner-llm-agent.readinessProbe` | object | enabled, 10s/12 | Fails when the heartbeat is >120s stale. |
| `planner-llm-agent.livenessProbe` | object | enabled, 30s/10 | Fails when the heartbeat is >300s stale. |
| `planner-llm-agent.resources` | object | requests `100m`/`100Mi`, limits `1`/`2Gi` | Container resources. |
| `planner-llm-agent.persistence.enabled` | bool | `true` | Create a PVC for `/data`. |
| `planner-llm-agent.persistence.size` | string | `50Gi` | Requested storage size. |
| `planner-llm-agent.persistence.storageClass` | string | `""` | StorageClass (empty = cluster default). |
| `planner-llm-agent.persistence.accessModes` | list | `[ReadWriteOnce]` | PVC access modes. |
| `planner-llm-agent.persistence.existingClaim` | string | `""` | Use an existing PVC (data survives disabling). |
| `planner-llm-agent.persistence.emptyDir` | object | `{}` | Used only when `persistence.enabled=false`. |
| `planner-llm-agent.strategy` | object | `RollingUpdate`, `maxSurge 0`/`maxUnavailable 1` | Deployment strategy. |
| `planner-llm-agent.serviceAccount.create` | bool | `false` | Create a dedicated ServiceAccount (required when `rbac.create` is true). |
| `planner-llm-agent.serviceAccount.name` | string | `""` | ServiceAccount name. |
| `planner-llm-agent.serviceAccount.annotations` | object | `{}` | ServiceAccount annotations. |
| `planner-llm-agent.rbac.create` | bool | `false` | Create a ClusterRoleBinding (**cluster-admin warning**; requires `serviceAccount.create: true`). |
| `planner-llm-agent.rbac.clusterRole` | string | `cluster-admin` | ClusterRole to bind. |
| `planner-llm-agent.automountServiceAccountToken` | bool | `false` | Mount an API token (forced on by `rbac.create`). |
| `planner-llm-agent.nodeSelector` | object | `{}` | Pod node selector. |
| `planner-llm-agent.tolerations` | list | `[]` | Pod tolerations. |
| `planner-llm-agent.affinity` | object | `{}` | Pod affinity. |
| `planner-llm-agent.extraEnv` | list | `[]` | Extra environment variables. |
| `planner-llm-agent.extraEnvFrom` | list | `[]` | Extra `envFrom` sources. |
| `planner-llm-agent.extraVolumes` | list | `[]` | Extra volumes. |
| `planner-llm-agent.extraVolumeMounts` | list | `[]` | Extra volume mounts. |

Size `resources.limits` for the agent **plus** `ceil(TASK_MAX_PARALLEL)` CLI
processes (each running task is one coding-agent CLI; the Qoder CLI needs a large
Node heap). The default `2Gi` fits one CLI process; raise it to run more in
parallel. `/data` holds task documents and work clones (50Gi default).

### Rollout and rollback

- `strategy: RollingUpdate` with `maxSurge: 0` / `maxUnavailable: 1` gives a
  `Recreate`-like guarantee: the old pod is stopped before the new one starts,
  so two pods never contend for the single `ReadWriteOnce` volume.
- Disabling the subchart removes the agent resources. The **chart-created PVC is
  then deleted**; to keep task documents and work clones, pre-create a PVC and
  set `persistence.existingClaim` before enabling the agent.
- The actions ConfigMap is directory-mounted, so an actions-file edit hot-reloads
  without restarting the pod.

### Adopting an existing agent

The subchart deploys in the **Planner release namespace**. An agent running in a
separate namespace (like the reference Kustomize install) cannot be adopted in
place — a cross-namespace PVC/ConfigMap reference is impossible. Migrating it
into the Planner release namespace needs a maintenance window to copy the 50Gi
`/data` volume. This chart does not migrate any existing agent.

### Distribution

Unchanged: this is a **Git-sourced chart**. The agent subchart is vendored in the
repository; there is no OCI/GitHub Pages/Artifact Hub publication and nothing to
`helm repo add`.

## Development

CI (`.github/workflows/helm-chart.yml`) runs on changes to this chart:

```bash
helm lint charts/planner
helm lint charts/planner -f charts/planner/ci/postgres-values.yaml
helm lint charts/planner -f charts/planner/ci/agent-values.yaml
helm dependency build charts/planner
helm package charts/planner --destination /tmp/chart
helm template planner charts/planner -n planner > /tmp/sqlite.yaml
helm template planner charts/planner -n planner -f charts/planner/ci/postgres-values.yaml > /tmp/postgres.yaml
helm template planner charts/planner -n planner -f charts/planner/ci/full-values.yaml > /tmp/full.yaml
helm template planner charts/planner -n planner > /tmp/disabled.yaml
helm template planner charts/planner -n planner -f charts/planner/ci/agent-values.yaml > /tmp/agent.yaml
helm template planner charts/planner -n planner --set networkPolicy.enabled=true > /tmp/netpol.yaml
```

The workflow then asserts the rendered resources (agent RBAC fails without a
dedicated ServiceAccount, namespace-scoped ClusterRoleBinding, STT-sized
resources, PDB gating, explicit egress deny) and validates the manifests with
[kubeconform](https://github.com/yannh/kubeconform) (`-strict`, checksum-verified
download).
