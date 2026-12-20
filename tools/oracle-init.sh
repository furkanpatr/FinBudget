#!/usr/bin/env bash
# Run only on a fresh Linux installation. Does not contact DuckDNS or start Docker.
set +x
set -euo pipefail
umask 077
export LC_ALL=C
[[ $# == 1 && $1 =~ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.duckdns\.org$ ]] ||
    { echo 'Expected a single lowercase DuckDNS hostname.' >&2; exit 1; }
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
[[ -f compose.oracle.yaml && ! -e .env && ! -L .env ]] ||
    { echo 'Use a fresh installation without a local .env file.' >&2; exit 1; }
command -v openssl >/dev/null
# Exclusive creation also prevents accidental key replacement during upgrades.
mkdir -- .secrets
export FINBUDGET_DP_CERT_PASSWORD
FINBUDGET_DP_CERT_PASSWORD=$(openssl rand -hex 32)
for key in POSTGRES_PASSWORD MIGRATOR_PASSWORD RUNTIME_PASSWORD JWT_KEY PROFILE_KEY; do
    value=$(openssl rand -hex 32)
    printf 'FINBUDGET_%s=%s\n' "$key" "$value"
done > .secrets/oracle.env
printf 'FINBUDGET_DP_CERT_PASSWORD=%s\nFINBUDGET_PUBLIC_HOST=%s\nFINBUDGET_TLS_BIND=127.0.0.1\n' \
    "$FINBUDGET_DP_CERT_PASSWORD" "$1" >> .secrets/oracle.env

# Feed the temporary private key directly to OpenSSL, never to a file or argument.
openssl req -newkey rsa:3072 -nodes -x509 -days 3650 -subj /CN=FinBudget-DataProtection \
    -keyout - -out - |
    openssl pkcs12 -export -passout env:FINBUDGET_DP_CERT_PASSWORD -out .secrets/dataprotection.pfx
openssl pkcs12 -in .secrets/dataprotection.pfx -passin env:FINBUDGET_DP_CERT_PASSWORD -noout
# The non-root API user reads only this encrypted bind mount. Parent is 0700.
chmod 0644 .secrets/dataprotection.pfx
echo 'Created local credentials. No service started.'
