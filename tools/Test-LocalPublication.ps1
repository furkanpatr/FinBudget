#requires -Version 7.4
using namespace System.Security.Cryptography
using namespace System.Security.Cryptography.X509Certificates
# Generate isolated short-lived certificates. Never mount the developer's .secrets.
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
Set-Location "$PSScriptRoot/.."
$project='finbudget-tls-'+[guid]::NewGuid().ToString('N')
$dir=Join-Path ([IO.Path]::GetTempPath()) $project
New-Item -ItemType Directory -Path "$dir/tls" | Out-Null
foreach($name in 'POSTGRES_PASSWORD','RUNTIME_PASSWORD','MIGRATOR_PASSWORD','JWT_KEY','DP_CERT_PASSWORD'){
    Set-Item "Env:FINBUDGET_$name" ([Convert]::ToHexString([RandomNumberGenerator]::GetBytes(32)))
}
$env:FINBUDGET_PUBLIC_HOST='finbudget.test'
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
$compose=@('compose','--project-directory',"$PWD",'-f',"$dir/base.yaml",'-f',"$dir/tls.yaml",'-p',$project)
try {
    docker @compose up -d --build --quiet-build
    $proxy=docker @compose ps -q proxy
    if(!$proxy){throw 'No TLS listener'}
    docker exec $proxy nginx -t
    $uri='https://finbudget.test:18443'
    $options=@('--noproxy','*','--resolve','finbudget.test:18443:127.0.0.1','--cacert',"$dir/tls/fullchain.pem",'-H','Host: finbudget.test','--max-time','8','-sS')
    for($i=0;$i -lt 30;$i++){
        $page=curl.exe @options "$uri/"
        if($page -match 'FinBudget'){break}
        Start-Sleep 1
    }
    if(!($page -match 'FinBudget')){throw 'Missing panel'}
    $response=curl.exe @options -D - -o NUL "$uri/api/future-payments"
    if(!($response -match ' 401 ') -or !($response -match 'Strict-Transport-Security')){throw 'HTTPS boundary'}
    $manifest=(curl.exe @options "$uri/manifest.webmanifest") | ConvertFrom-Json
    if($manifest.display -ne 'standalone'){throw 'Missing standalone manifest'}
    $badOptions=$options -replace '^Host: finbudget.test$','Host: unrelated.invalid'
    $bad=curl.exe @badOptions -o NUL -w '%{http_code}' "$uri/api/future-payments"
    if($bad -ne '400'){throw 'Unexpected host accepted'}
    Write-Output 'PASS isolated HTTPS, panel, HSTS, authorization, manifest and host boundary'
} finally {
    if($project -match '^finbudget-tls-[a-f0-9]{32}$'){docker @compose down -v --rmi local}
    foreach($file in 'tls/privkey.pem','dataprotection.pfx'){
        Remove-Item -LiteralPath (Join-Path $dir $file)
    }
}
