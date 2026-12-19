#requires -Version 7.4
# The destination must be encrypted and access restricted by the operator.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Destination)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$folder = (Resolve-Path -LiteralPath $Destination).ProviderPath
$repo = (Resolve-Path "$PSScriptRoot/..").ProviderPath
if ($folder -eq $repo -or $folder.StartsWith($repo+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)) {
    throw 'Use an encrypted destination outside the checkout.'
}
if (!$env:FINBUDGET_MANAGED_HOST -or $env:PGHOST -ne $env:FINBUDGET_MANAGED_HOST -or
    [Uri]::CheckHostName($env:PGHOST) -notin @('Dns','IPv4') -or $env:PGHOSTADDR -or $env:PGSERVICE -or
    $env:PGDATABASE -cne 'finbudget' -or $env:PGUSER -cne 'finbudget_migrator' -or
    $env:PGSSLMODE -cne 'verify-full' -or !$env:PGSSLROOTCERT) {
    throw 'Expected the pinned, TLS-verified direct FinBudget migration connection.'
}
$file = Join-Path $folder ('finbudget-'+[datetime]::UtcNow.ToString('yyyyMMddTHHmmssZ')+'-'+[guid]::NewGuid().ToString('N')+'.dump')
pg_dump --no-password --format=custom --schema=public --lock-wait-timeout=5s --file="$file.partial"
$entries = pg_restore --list "$file.partial"
foreach ($table in 'schemaversions','expenses','incomes','create_requests','protection_keys','push_state') {
    if (!($entries -match " TABLE DATA public $table ")) { throw "Incomplete archive ($table)" }
}
# Decompress the complete archive without executing its SQL.
$sink = if ($IsWindows) { 'NUL' } else { '/dev/null' }
pg_restore --exit-on-error --file=$sink "$file.partial"
Move-Item -LiteralPath "$file.partial" -Destination $file
(Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash | Set-Content -LiteralPath "$file.sha256" -Encoding ascii
Write-Output "Archive checked. Verify a separate restore before relying on this backup: $file"
