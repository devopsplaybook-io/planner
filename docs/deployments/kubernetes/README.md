# Deploying with Kubernetes.

In the [planner](planner) directory, you will find an example of deployment using Yaml files (with Kustomize)

The Kustomize base does **not** render the `planner-secrets` Secret: the base
never ships a default or empty signing key. Create the Secret with a strong
`JWT_KEY` before applying the manifests (the server refuses to start with an
empty or weak key, and a missing Secret fails fast as
`CreateContainerConfigError`):

```bash
kubectl create namespace planner
kubectl -n planner create secret generic planner-secrets \
  --from-literal=JWT_KEY="$(openssl rand -hex 32)"
```

Never commit a real key to the repository.

To launch the application in Kubernetes:

```bash
git clone https://github.com/devopsplaybook-io/planner
cd planner/docs/deployments/kubernetes/planner
kubectl kustomize . | kubectl apply -f -
```

The container runs as the non-root `node` user (UID/GID 1000). The example
gives the pod `fsGroup: 1000` so the `/data` persistent volume is writable by
that user; if you use your own volume definition, make sure it is writable by
UID/GID 1000.

## Upgrading from an older base (`jwtKey` key)

Earlier revisions of this Kustomize base referenced the Secret key `jwtKey`,
while the Helm chart (and this base) use `JWT_KEY` (`existingSecret.keys.jwtKey`
in the chart values). If your existing `planner-secrets` Secret still stores the
signing key under `jwtKey`, migrate it before deploying:

```bash
# Replace the path with your base64-encoded JWT key (or recreate the Secret)
kubectl patch secret planner-secrets -n planner --type=json \
  -p '[{"op":"replace","path":"/data/JWT_KEY","value":"<base64 JWT>"},{"op":"remove","path":"/data/jwtKey"}]'
```

Alternatively delete and recreate the Secret with `JWT_KEY`, then restart the
pod. Rotating the key invalidates all user sessions (API keys are unaffected).
