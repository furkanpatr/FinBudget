#requires -Version 7.4
# Use an encrypted directory outside the checkout. Keep the PFX password separately.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Destination,
    [string]$DatabaseContainer='finbudget-db-1',
    [string]$ApiContainer='finbudget-api-1',
    [switch]$Fixture
)
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
$base=(Resolve-Path -LiteralPath $Destination).Path
$repo=(Resolve-Path "$PSScriptRoot/..").Path
if($base -eq $repo -or $base.StartsWith($repo+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){throw 'Choose a destination outside the checkout.'}
if($DatabaseContainer -notmatch '^[a-zA-Z0-9][a-zA-Z0-9_.-]+$' -or $ApiContainer -notmatch '^[a-zA-Z0-9][a-zA-Z0-9_.-]+$'){throw 'Invalid container'}
$database=if($Fixture){'finbudget_automated_test'}else{'finbudget'}
$dir=Join-Path $base ('finbudget-'+[datetime]::UtcNow.ToString('yyyyMMddTHHmmssZ')+'-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $dir | Out-Null
# PowerShell 7.4+ redirects native stdout as bytes.
docker exec $DatabaseContainer sh -ec 'exec pg_dump -U "${POSTGRES_USER:-postgres}" -d "$1" --format=custom --no-privileges' backup $database > "$dir/database.dump"
if(!$Fixture){
    docker cp "${ApiContainer}:/app/DataProtection-Keys" "$dir/keys"
    docker cp "${ApiContainer}:/run/secrets/dataprotection.pfx" "$dir/dataprotection.pfx"
    if(!(Get-ChildItem "$dir/keys" -File) -or !(Get-Item "$dir/dataprotection.pfx").Length){throw 'Missing key material'}
}
$id=docker run --rm -d --network none -e POSTGRES_HOST_AUTH_METHOD=trust postgres:18
if($id -notmatch '^[0-9a-f]{64}$'){throw 'Restore container did not start'}
try {
    docker cp "$dir/database.dump" "${id}:/tmp/restore.dump"
    docker exec $id sh -ec 'for i in $(seq 1 60); do if pg_isready -h 127.0.0.1 -U postgres >/dev/null; then exit 0; fi; sleep 1; done; exit 1'
    docker exec $id pg_restore --schema=public -U postgres -d postgres --exit-on-error --single-transaction --no-privileges --no-owner /tmp/restore.dump
    $count=docker exec $id psql -X -U postgres -Atc 'SELECT count(*) FROM public.schemaversions'
    if([int]$count -lt 18){throw 'Unexpected schema'}
    docker exec $id psql -X -U postgres -Atc "SELECT day, feature, uses, 'public.add_feature_usage(date,text,bigint)'::regprocedure FROM public.feature_usage LIMIT 0"
    if($LASTEXITCODE -ne 0){throw 'Unexpected usage schema'}
    docker exec $id psql -X -U postgres -Atc 'SELECT token_hash, session_id, user_id, credential, expires_at FROM public.device_sessions LIMIT 0'
    if($LASTEXITCODE -ne 0){throw 'Unexpected device session schema'}
    if($Fixture){
        $sql=@'
SELECT format('SELECT %L, count(*), md5(coalesce(string_agg(to_jsonb(t)::text, chr(10) ORDER BY to_jsonb(t)::text),'''')) FROM public.%I t',tablename,tablename)
FROM pg_tables WHERE schemaname='public' ORDER BY tablename
\gexec
'@
        $source=$sql | docker exec -i $DatabaseContainer sh -ec 'psql -X -At -v ON_ERROR_STOP=1 -U "${POSTGRES_USER:-postgres}" -d finbudget_automated_test'
        $target=$sql | docker exec -i $id psql -X -At -v ON_ERROR_STOP=1 -U postgres
        if(!$source -or ($source -join '|') -cne ($target -join '|')){throw 'Restored fixture differs'}
    }
    $hashes=Get-ChildItem $dir -Recurse -File | ForEach-Object {
        (Get-FileHash $_.FullName).Hash+'  '+[IO.Path]::GetRelativePath($dir,$_.FullName)
    }
    $hashes | Set-Content "$dir/verified.sha256"
    Write-Output "Restore verified ($count migrations): $dir"
} finally {
    docker stop $id | Out-Null
}
