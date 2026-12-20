#!/usr/bin/env bash
# Yalnızca GitHub’ın sağladığı geçici Linux ortamında çalıştırın.
set +x
set -euo pipefail

fail() { printf '%s\n' "$*" >&2; exit 1; }
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux &&
   ${RUNNER_ENVIRONMENT:-} == github-hosted && ${GITHUB_RUN_ID:-} =~ ^[0-9]+$ ]] ||
    fail 'Publication smoke test requires a GitHub-hosted Linux runner.'
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
[[ $(pwd -P) == "$(cd -- "${GITHUB_WORKSPACE:?}" && pwd -P)" ]] ||
    fail 'Publication smoke test must run in the CI checkout.'
[[ ! -e .secrets && ! -L .secrets ]] || fail 'Refusing to reuse an existing .secrets path.'
project="finbudget-f06-${GITHUB_RUN_ID}"
label="label=com.docker.compose.project=$project"
containers=$(docker ps -aq --filter "$label")
volumes=$(docker volume ls -q --filter "$label")
networks=$(docker network ls -q --filter "$label")
[[ -z $containers && -z $volumes && -z $networks ]] ||
    fail 'Refusing to reuse an existing Compose project.'
compose=(docker compose -f compose.yaml -f compose.tls.yaml -p "$project")
if [[ ${1:-} == oracle ]]; then
    [[ $(uname -m) == aarch64 ]] || fail 'Oracle test requires native ARM64.'
    compose+=(-f compose.oracle.yaml)
    export FINBUDGET_LE_ROOT="$PWD/.secrets/letsencrypt"
fi

if missing_pfx=$(timeout 30s docker run --network none -e ASPNETCORE_ENVIRONMENT=Production finbudget-api:ci 2>&1); then
    fail 'Production unexpectedly started without a Data Protection certificate.'
fi
[[ $missing_pfx == *'Production ortaminda Data Protection sertifikasi bulunamadi'* ]] ||
    fail 'Production did not reject the missing PFX for the expected reason.'

umask 077
mkdir -p -- .secrets/tls
export FINBUDGET_PUBLIC_HOST=finbudget.test FINBUDGET_TLS_BIND=127.0.0.1
db_password() { local value; value=$(openssl rand -hex 32) && printf '%s;%s' "${value:0:32}" "${value:32}"; }
FINBUDGET_POSTGRES_PASSWORD=$(db_password)
FINBUDGET_MIGRATOR_PASSWORD=$(db_password)
FINBUDGET_RUNTIME_PASSWORD=$(db_password)
FINBUDGET_JWT_KEY=$(openssl rand -hex 32)
FINBUDGET_DP_CERT_PASSWORD=$(openssl rand -hex 32)
FINBUDGET_PROFILE_KEY=$(openssl rand -hex 32)
export FINBUDGET_PROFILE_KEY
export FINBUDGET_POSTGRES_PASSWORD FINBUDGET_MIGRATOR_PASSWORD FINBUDGET_RUNTIME_PASSWORD
export FINBUDGET_JWT_KEY FINBUDGET_DP_CERT_PASSWORD
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=FinBudget-CI-DataProtection \
    -keyout .secrets/dp.key -out .secrets/dp.pem 2>/dev/null
openssl pkcs12 -export -keypbe AES-256-CBC -certpbe AES-256-CBC -macalg sha256 \
    -inkey .secrets/dp.key -in .secrets/dp.pem -out .secrets/dataprotection.pfx \
    -passout env:FINBUDGET_DP_CERT_PASSWORD
# API yönetici yetkisiyle çalışmadığından yalnızca test sertifikasına okuma izni veriyoruz.
chmod 0644 .secrets/dataprotection.pfx
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=FinBudget-CI-CA \
    -addext 'basicConstraints=critical,CA:TRUE' -addext 'keyUsage=critical,keyCertSign,cRLSign' \
    -keyout .secrets/ca.key -out .secrets/ca.pem 2>/dev/null
openssl req -new -newkey rsa:2048 -nodes -subj "/CN=$FINBUDGET_PUBLIC_HOST" \
    -keyout .secrets/tls/privkey.pem -out .secrets/tls.csr 2>/dev/null
issue_leaf() {
    openssl x509 -req -days 1 -sha256 -set_serial "$1" -in .secrets/tls.csr \
        -CA .secrets/ca.pem -CAkey .secrets/ca.key -out .secrets/tls/fullchain.pem \
        -extfile <(printf '[leaf]\nsubjectAltName=DNS:%s\nextendedKeyUsage=serverAuth\n' "$FINBUDGET_PUBLIC_HOST") \
        -extensions leaf 2>/dev/null
}
issue_leaf 0x1001

# Match Certbot's directory mounts and relative links without any ACME traffic.
if [[ ${1:-} == oracle ]]; then
    live="$FINBUDGET_LE_ROOT/live/$FINBUDGET_PUBLIC_HOST"
    archive="$FINBUDGET_LE_ROOT/archive/$FINBUDGET_PUBLIC_HOST"
    mkdir -p "$live" "$archive"
    for file in fullchain privkey; do
        cp ".secrets/tls/$file.pem" "$archive/${file}1.pem"
        ln -s "../../archive/$FINBUDGET_PUBLIC_HOST/${file}1.pem" "$live/$file.pem"
    done
fi

"${compose[@]}" up --detach --build proxy
for service in api db; do
    container=$("${compose[@]}" ps --quiet "$service")
    [[ -n $container && $(docker inspect --format '{{len .HostConfig.PortBindings}}' "$container") == 0 ]] ||
        fail "$service is missing or has a published port."
done

request_status() {
    curl --silent --show-error --connect-timeout 2 --max-time 4 --output /dev/null \
        --write-out '%{http_code}' --cacert .secrets/ca.pem --noproxy '*' \
        --resolve "$FINBUDGET_PUBLIC_HOST:443:127.0.0.1" "$@" \
        "https://$FINBUDGET_PUBLIC_HOST/api/expenses"
}
for ((attempt=1; attempt<=60; attempt++)); do
    status=$(request_status 2>/dev/null || true)
    [[ $status != 401 ]] || break
    sleep 1
done
[[ $status == 401 ]] || fail 'Trusted TLS request did not reach API authorization.'
registration=$(printf '{"name":"TLS","surname":"Test","phone":"5551112233","email":"tls@example.invalid","password":"%s"}' "$(openssl rand -hex 20)")
status=$(curl --silent --show-error --max-time 15 --output /dev/null --write-out '%{http_code}' \
    --cacert .secrets/ca.pem --noproxy '*' --resolve "$FINBUDGET_PUBLIC_HOST:443:127.0.0.1" \
    -H 'Content-Type: application/json' --data-binary @- \
    "https://$FINBUDGET_PUBLIC_HOST/api/auth/register" <<< "$registration")
[[ $status == 201 ]] || fail 'Runtime registration with a semicolon password failed.'
[[ $(request_status -H 'Host: unexpected.test') == 400 ]] || fail 'Unexpected Host was accepted.'
[[ $(request_status -H 'X-Forwarded-Proto: http' -H 'X-Forwarded-Proto: https') == 401 ]] ||
    fail 'The proxy did not replace caller-supplied forwarded protocol headers.'

served_serial() {
    local certificate
    certificate=$(timeout 5s openssl s_client -connect 127.0.0.1:443 \
        -servername "$FINBUDGET_PUBLIC_HOST" -verify_hostname "$FINBUDGET_PUBLIC_HOST" \
        -CAfile .secrets/ca.pem -verify_return_error </dev/null 2>/dev/null) || return
    openssl x509 -noout -serial <<< "$certificate"
}
[[ $(served_serial) == 'serial=1001' ]] || fail 'Unexpected initial TLS certificate.'
issue_leaf 0x1002
if [[ ${1:-} == oracle ]]; then
    cp .secrets/tls/fullchain.pem "$archive/fullchain2.pem"
    ln -sfn "../../archive/$FINBUDGET_PUBLIC_HOST/fullchain2.pem" "$live/fullchain.pem"
fi
"${compose[@]}" exec -T proxy nginx -t
"${compose[@]}" exec -T proxy nginx -s reload
for ((attempt=1; attempt<=20; attempt++)); do
    serial=$(served_serial 2>/dev/null || true)
    [[ $serial != 'serial=1002' ]] || break
    sleep 1
done
[[ $serial == 'serial=1002' && $(request_status) == 401 ]] ||
    fail 'The renewed TLS certificate was not served successfully.'
printf '%s\n' 'Publication TLS, host boundary, private ports and certificate renewal verified.'
