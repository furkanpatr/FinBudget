#requires -Version 7.4
using namespace System.Security.Cryptography
using namespace System.Security.Cryptography.X509Certificates
# Generate isolated short-lived certificates. Never mount the developer's .secrets.
param([switch]$OracleArm64)
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
Set-Location "$PSScriptRoot/.."
$project='finbudget-tls-'+[guid]::NewGuid().ToString('N')
$dir=Join-Path ([IO.Path]::GetTempPath()) $project
New-Item -ItemType Directory -Path "$dir/tls" | Out-Null
foreach($name in 'POSTGRES_PASSWORD','RUNTIME_PASSWORD','MIGRATOR_PASSWORD','JWT_KEY','DP_CERT_PASSWORD','PROFILE_KEY'){
    Set-Item "Env:FINBUDGET_$name" ([Convert]::ToHexString([RandomNumberGenerator]::GetBytes(32)))
}
$env:FINBUDGET_PUBLIC_HOST='finbudget.test'
$env:FINBUDGET_PRIVACY_EMAIL='privacy@example.invalid'
$env:FINBUDGET_TLS_BIND='127.0.0.1'
function New-TestCertificate([string]$dnsName){
    $key=[RSA]::Create(2048)
    $request=[CertificateRequest]::new("CN=$dnsName",$key,[HashAlgorithmName]::SHA256,[RSASignaturePadding]::Pkcs1)
    $san=[SubjectAlternativeNameBuilder]::new()
    $san.AddDnsName($dnsName)
    $request.CertificateExtensions.Add($san.Build())
    $request.CreateSelfSigned([DateTimeOffset]::Now.AddMinutes(-5),[DateTimeOffset]::Now.AddHours(1))
}
$dp=New-TestCertificate 'dp.test'
[IO.File]::WriteAllBytes("$dir/dataprotection.pfx",$dp.Export([X509ContentType]::Pfx,$env:FINBUDGET_DP_CERT_PASSWORD))
$tls=New-TestCertificate $env:FINBUDGET_PUBLIC_HOST
$tls.ExportCertificatePem() | Set-Content "$dir/tls/fullchain.pem" -Encoding ascii
[RSACertificateExtensions]::GetRSAPrivateKey($tls).ExportPkcs8PrivateKeyPem() | Set-Content "$dir/tls/privkey.pem" -Encoding ascii
$path=$dir.Replace('\','/')
(Get-Content compose.yaml -Raw).Replace('./.secrets/',"$path/") | Set-Content "$dir/base.yaml"
(Get-Content compose.tls.yaml -Raw).Replace('./.secrets/',"$path/").Replace(':443:443',':18443:443') | Set-Content "$dir/tls.yaml"
$compose=@('compose','--env-file','NUL','--project-directory',"$PWD",'-f',"$dir/base.yaml",'-f',"$dir/tls.yaml",'-p',$project)
if($OracleArm64){
    # Linux volumes preserve Certbot's relative symlinks on Windows hosts.
    @'
services:
  proxy:
    volumes: !override
      - ./deploy/nginx.conf:/etc/nginx/nginx.conf:ro
      - live:/etc/nginx/tls:ro
      - archive:/etc/archive/finbudget.test:ro
  issue:
    image: nginx:stable-alpine
    platform: linux/arm64
    network_mode: none
    entrypoint: ["sh","-ec"]
    volumes:
      - live:/live
      - archive:/archive
      - ${TEST_TLS_DIR}:/input:ro
volumes:
  live: {}
  archive: {}
'@ | Set-Content "$dir/fixture.yaml"
    $env:TEST_TLS_DIR="$path/tls"
    $compose+=@('-f','compose.oracle.yaml','-f',"$dir/fixture.yaml")
}
function Install-TestLeaf([int]$serial) {
    docker @compose run --rm --no-deps issue 'for k in fullchain privkey; do cp "/input/$k.pem" "/archive/$k$1.pem"; ln -sfn "../../archive/finbudget.test/$k$1.pem" "/live/$k.pem"; done' issue $serial
}
try {
    if($OracleArm64){Install-TestLeaf 1}
    docker @compose up -d --build --quiet-build proxy
    $proxy=docker @compose ps -q proxy
    if(!$proxy){throw 'No TLS listener'}
    docker exec $proxy nginx -t
    foreach($service in 'api','db') {
        $id=docker @compose ps -q $service
        if(!$id -or (docker inspect --format '{{len .HostConfig.PortBindings}}' $id) -ne '0'){throw "$service exposure"}
        if($OracleArm64 -and (docker exec $id uname -m) -ne 'aarch64'){throw 'Expected ARM64'}
    }
    $uri='https://finbudget.test:18443'
    $options=@('--noproxy','*','--resolve','finbudget.test:18443:127.0.0.1','--cacert',"$dir/tls/fullchain.pem",'-H','Host: finbudget.test','--max-time','8','-sS')
    for($i=0;$i -lt 30;$i++){
        $page=curl.exe @options --retry 4 --retry-connrefused "$uri/"
        if($page -match 'FinBudget'){break}
        Start-Sleep 1
    }
    if(!($page -match 'FinBudget')){throw 'Missing panel'}
    $privacy=curl.exe @options "$uri/privacy.html"
    if(!($privacy -match 'href="mailto:privacy@example.invalid"')){throw 'Missing privacy contact'}
    Write-Output 'PASS public privacy contact'
    $response=curl.exe @options -D - -o NUL "$uri/api/future-payments"
    if(!($response -match ' 401 ') -or !($response -match 'Strict-Transport-Security')){throw 'HTTPS boundary'}
    $manifest=(curl.exe @options "$uri/manifest.webmanifest") | ConvertFrom-Json
    if($manifest.display -ne 'standalone'){throw 'Missing standalone manifest'}
    $badOptions=$options -replace '^Host: finbudget.test$','Host: unrelated.invalid'
    $bad=curl.exe @badOptions -o NUL -w '%{http_code}' "$uri/api/future-payments"
    if($bad -ne '400'){throw 'Unexpected host accepted'}
    Write-Output 'PASS isolated HTTPS, panel, HSTS, authorization, manifest and host boundary'
    $credentials=@{email=([guid]::NewGuid().ToString()+'@example.invalid');password=[guid]::NewGuid().ToString('N')}
    $json=@('-H','Content-Type: application/json','--data-binary','@-','-o','NUL','-w','%{http_code}')
    $registration=$credentials+@{name='Test';surname='Device'}
    $status=($registration|ConvertTo-Json -Compress) | curl.exe @options @json "$uri/api/auth/register"
    if($status -ne '201'){throw "Registration returned $status"}
    $status=($credentials|ConvertTo-Json -Compress) | curl.exe @options @json -H 'X-FinBudget-Session: remember' -c "$dir/device.txt" "$uri/api/auth/login"
    if($status -ne '200' -or !(Select-String -Quiet -LiteralPath "$dir/device.txt" -SimpleMatch '__Host-finbudget')){throw "Device login returned $status"}
    docker @compose restart api
    $status=curl.exe @options --retry 8 --retry-delay 2 --retry-all-errors -X POST -H 'X-FinBudget-Session: restore' -b "$dir/device.txt" -o NUL -w '%{http_code}' "$uri/api/auth/session"
    if($status -ne '200'){throw "Session after restart returned $status"}
    Write-Output 'PASS synthetic registration, device login and session restore after restart'
    if($OracleArm64){
        $tls=New-TestCertificate $env:FINBUDGET_PUBLIC_HOST
        $tls.ExportCertificatePem() | Set-Content "$dir/tls/fullchain.pem" -Encoding ascii
        [RSACertificateExtensions]::GetRSAPrivateKey($tls).ExportPkcs8PrivateKeyPem() | Set-Content "$dir/tls/privkey.pem" -Encoding ascii
        Install-TestLeaf 2
        docker exec $proxy nginx -t
        docker exec $proxy nginx -s reload
        Start-Sleep 2
        $status=curl.exe @options --retry 4 --retry-all-errors -o NUL -w '%{http_code}' "$uri/api/future-payments"
        if($status -ne '401'){throw 'TLS renewal failed'}
        Write-Output 'PASS ARM64, private ports and renewed TLS certificate'
    }
} finally {
    try {
        if($project -match '^finbudget-tls-[a-f0-9]{32}$'){docker @compose down -v --rmi local}
    } finally {
        if((Split-Path $dir -Parent) -eq [IO.Path]::GetTempPath().TrimEnd('\') -and (Split-Path $dir -Leaf) -match '^finbudget-tls-[a-f0-9]{32}$'){
            Remove-Item -LiteralPath $dir -Recurse -Force
        }
    }
}
