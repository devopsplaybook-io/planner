# Planner Helm chart

Helm chart for [Planner](https://github.com/devopsplaybook-io/planner) — a task
and project management application served by a single all-in-one container
(Fastify API + pre-generated Nuxt SPA). The container listens on `0.0.0.0:8080`,
exposes a health endpoint at `GET /api/status` and runs as the non-root
`node` user (UID/GID 1000). A persistent `/data` volume is required.

This chart covers the **core Planner application** only. The Planner LLM Agent
is packaged separately.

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
| `terminationGracePeriodSeconds` | int | `30` | Pod termination grace period. |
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
| `resources` | object | requests `100m`/`20Mi`, limits `1`/`500Mi` | Container resources. |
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
| `networkPolicy.ingress` | list | `[]` | NetworkPolicy ingress rules. |
| `networkPolicy.egress` | list | `[]` | NetworkPolicy egress rules. |
| `podDisruptionBudget.enabled` | bool | `false` | Create a PodDisruptionBudget. |
| `podDisruptionBudget.minAvailable` | int | `1` | PDB `minAvailable`. |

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
When `networkPolicy.enabled: true` with empty rule lists it renders a
deny-all policy (the safe default); supply `ingress`/`egress` rules to open
traffic.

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
2. Stop/delete the Kustomize-managed Deployment, Service and ConfigMap.
3. `helm install planner ./charts/planner -n planner` (or set
   `persistence.existingClaim: planner` and `existingSecret.name: planner-secrets`
   explicitly).

### Chart and application versions

The chart `version` is independent of the application version. Chart
`appVersion` tracks the application version in the repository's root
`package.json`, and `image.tag` defaults to it. Adding or updating the chart
does not itself bump the application version.

## Development

CI (`.github/workflows/helm-chart.yml`) runs on changes to this chart:

```bash
helm lint charts/planner
helm lint charts/planner -f charts/planner/ci/postgres-values.yaml
helm template planner charts/planner -n planner > /tmp/sqlite.yaml
helm template planner charts/planner -n planner -f charts/planner/ci/postgres-values.yaml > /tmp/postgres.yaml
helm template planner charts/planner -n planner -f charts/planner/ci/full-values.yaml > /tmp/full.yaml
```

and validates the rendered manifests with
[kubeconform](https://github.com/yannh/kubeconform) (`-strict`).
