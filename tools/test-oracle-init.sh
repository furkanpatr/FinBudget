#!/usr/bin/env bash
set -euo pipefail
umask 077
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
fixture=$(mktemp -d)
trap 'rm -rf -- "$fixture"' EXIT
mkdir "$fixture/tools"
cp tools/oracle-init.sh tools/oracle-compose.sh "$fixture/tools/"
cd "$fixture"
touch compose.oracle.yaml
for host in 'example.com' 'a.b.duckdns.org' '-bad.duckdns.org' 'x.duckdns.org/..'; do
    if bash tools/oracle-init.sh "$host" 2>/dev/null; then exit 1; fi
done
[[ ! -e .secrets ]]
touch .env
if bash tools/oracle-init.sh fixture.duckdns.org 2>/dev/null; then exit 1; fi
mv .env blocked.env
bash tools/oracle-init.sh fixture.duckdns.org
[[ $(grep -Ec '^[A-Z_]+=[a-f0-9]{64}$' .secrets/oracle.env) == 6 ]]
[[ $(cut -d= -f2 .secrets/oracle.env | sort -u | wc -l) == 8 ]]
grep -qx 'FINBUDGET_TLS_BIND=127.0.0.1' .secrets/oracle.env
if [[ $(uname -s) == Linux ]]; then
    [[ $(stat -c %a .secrets) == 700 && $(stat -c %a .secrets/oracle.env) == 600 ]]
fi
export FINBUDGET_DP_CERT_PASSWORD
FINBUDGET_DP_CERT_PASSWORD=$(sed -n 's/^FINBUDGET_DP_CERT_PASSWORD=//p' .secrets/oracle.env)
openssl pkcs12 -in .secrets/dataprotection.pfx -passin env:FINBUDGET_DP_CERT_PASSWORD -nodes -nocerts |
    openssl pkey -check -noout
sha256sum .secrets/* > before
if bash tools/oracle-init.sh fixture.duckdns.org 2>/dev/null; then exit 1; fi
sha256sum -c before

# Record only mock commands. Never let a test run a Docker service.
mkdir bin
cat > bin/docker <<'MOCK'
#!/usr/bin/env bash
[[ -z ${FINBUDGET_TLS_BIND:-} && -z ${COMPOSE_PROJECT_NAME:-} ]] || exit 1
echo "$*" >> calls
if [[ -e reject && $* == *'nginx -t' ]]; then exit 1; fi
MOCK
chmod +x bin/docker
export PATH="$PWD/bin:$PATH" FINBUDGET_TLS_BIND=0.0.0.0 COMPOSE_PROJECT_NAME=other
bash tools/oracle-compose.sh
RENEWED_LINEAGE=/etc/letsencrypt/live/other bash tools/oracle-compose.sh reload
[[ $(wc -l < calls) == 1 ]]
grep -q 'compose.oracle.yaml config --quiet$' calls
RENEWED_LINEAGE=/etc/letsencrypt/live/fixture.duckdns.org bash tools/oracle-compose.sh reload
[[ $(wc -l < calls) == 3 ]]
sed -n '2p' calls | grep -q 'proxy nginx -t$'
sed -n '3p' calls | grep -q 'proxy nginx -s reload$'
touch reject
if RENEWED_LINEAGE=/etc/letsencrypt/live/fixture.duckdns.org bash tools/oracle-compose.sh reload; then exit 1; fi
[[ $(wc -l < calls) == 4 ]]
tail -1 calls | grep -q 'proxy nginx -t$'
echo 'Oracle initialization and renewal guard PASS'
