#!/bin/bash

set -euo pipefail

usage() {
    cat <<'EOF'
Usage: run-dev-dependencies-rebuild.sh [--update] [--reset] [--audit-fix]

Installs/refreshes the dependencies of every package in the repository.
By default this runs `npm ci` (or `npm install` when there is no lockfile)
and never modifies package.json or deletes files.

Options:
  --update      Update dependency ranges in package.json (npm-check-updates -u)
  --reset       Delete node_modules and package-lock.json before installing
  --audit-fix   Run `npm audit fix` (never --force) after installing
  -h, --help    Show this help
EOF
}

UPDATE=0
RESET=0
AUDIT_FIX=0
for arg in "$@"; do
    case "$arg" in
        --update) UPDATE=1 ;;
        --reset) RESET=1 ;;
        --audit-fix) AUDIT_FIX=1 ;;
        -h|--help) usage; exit 0 ;;
        *) echo "Unknown option: $arg" >&2; usage >&2; exit 1 ;;
    esac
done

REPO_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )/../.." && pwd )"

if command -v pm2 >/dev/null 2>&1; then
    pm2 delete all || true
fi

update_dependencies_in_folder() {
    local target_dir="$1"

    echo "==== Updating dependencies in: ${target_dir}"

    cd "${target_dir}"

    if [ "${UPDATE}" -eq 1 ]; then
        # Update dependency ranges in package.json where possible.
        npx --yes npm-check-updates -u
    fi

    if [ "${RESET}" -eq 1 ]; then
        rm -fr node_modules
        rm -f package-lock.json
    fi

    if [ "${UPDATE}" -eq 1 ] || [ ! -f package-lock.json ]; then
        npm install
    else
        npm ci
    fi

    if [ "${AUDIT_FIX}" -eq 1 ]; then
        npm audit fix || true
    fi
}

for dir in "${REPO_DIR}"/*; do
    if [[ -d "${dir}" && -f "${dir}/package.json" ]]; then
        update_dependencies_in_folder "${dir}"
    fi
done
