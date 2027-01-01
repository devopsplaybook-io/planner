#!/bin/bash
set -euo pipefail

SERVICE_DIR="$( cd "$( dirname "$0" )" && pwd )"
cd "${SERVICE_DIR}"

TRAEFIK_VERSION="v3.8.3"

detect_arch() {
    case "$(uname -m)" in
        x86_64) echo "amd64" ;;
        aarch64|arm64) echo "arm64" ;;
        *) echo "Unsupported architecture: $(uname -m)" >&2; exit 1 ;;
    esac
}

download_traefik() {
    local arch="$1"
    local sha archive url tmpdir
    case "${arch}" in
        amd64) sha="363fd1d499dd6a17b9acab8650a254f9d3581f115c0d46c8f6ad21fc98743cd1" ;;
        arm64) sha="eba6d6d2ba625e757aa1c4eb0556aff69427939defa769199e45792d4b6dea23" ;;
        *) echo "Unsupported architecture: ${arch}" >&2; exit 1 ;;
    esac
    archive="traefik_${TRAEFIK_VERSION}_linux_${arch}.tar.gz"
    url="https://github.com/traefik/traefik/releases/download/${TRAEFIK_VERSION}/${archive}"
    # Same filesystem as bin/ so the final mv is atomic; removed on any failure
    tmpdir="$(mktemp -d "${SERVICE_DIR}/.traefik-download.XXXXXX")"
    trap "rm -rf '${tmpdir}'" EXIT
    wget -O "${tmpdir}/${archive}" "${url}"
    printf '%s  %s\n' "${sha}" "${tmpdir}/${archive}" | sha256sum -c -
    tar -xzf "${tmpdir}/${archive}" -C "${tmpdir}"
    mkdir -p bin
    mv "${tmpdir}/traefik" bin/traefik
    chmod +x bin/traefik
    rm -rf "${tmpdir}"
    trap - EXIT
}

FORCE=0
for arg in "$@"; do
    case "${arg}" in
        --force) FORCE=1 ;;
        *) echo "Unknown argument: ${arg}" >&2; exit 1 ;;
    esac
done

ARCH="$(detect_arch)"
if [ "${FORCE}" -eq 1 ] || [ ! -f bin/traefik ]; then
    download_traefik "${ARCH}"
fi

cd "${SERVICE_DIR}"
./bin/traefik \
    --entryPoints.web.address=:9008 \
    --providers.file.watch=true \
    --providers.file.filename=traefik-rules.yml
