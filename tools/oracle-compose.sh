#!/usr/bin/env bash
# Only use the Oracle project and its credentials, including during renewal.
set +x
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
[[ -f .secrets/oracle.env && -s .secrets/dataprotection.pfx ]] ||
    { echo 'Missing Oracle credentials.' >&2; exit 1; }
compose() {
    env -i PATH="$PATH" HOME="${HOME:-/root}" docker compose --env-file .secrets/oracle.env \
        -p finbudget-oracle -f compose.yaml -f compose.tls.yaml -f compose.oracle.yaml "$@"
}
case "${1:-check}" in
    check) compose config --quiet ;;
    status) compose ps -a ;;
    reload)
        host=$(sed -n 's/^FINBUDGET_PUBLIC_HOST=//p' .secrets/oracle.env)
        [[ ${RENEWED_LINEAGE:-} == "/etc/letsencrypt/live/$host" ]] || exit 0
        compose exec -T proxy nginx -t
        compose exec -T proxy nginx -s reload ;;
    start)
        [[ $(uname -m) == aarch64 ]] || { echo 'ARM64 required.' >&2; exit 1; }
        compose config --quiet
        compose up -d --build proxy ;;
    *) echo 'Expected check, status, reload or start.' >&2; exit 1 ;;
esac
