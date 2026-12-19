#requires -Version 7.4
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Destination)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$file = [IO.Path]::GetFullPath($Destination, $PWD.ProviderPath)
$repo = [IO.Path]::GetFullPath("$PSScriptRoot/..") + [IO.Path]::DirectorySeparatorChar
if ([IO.Path]::GetExtension($file) -ne '.html' -or (Test-Path -LiteralPath $file) -or
    $file.StartsWith($repo,[StringComparison]::OrdinalIgnoreCase)) {
    throw 'Depo dışında, henüz var olmayan bir .html dosyası seçin.'
}
$folder = Get-Item -LiteralPath ([IO.Path]::GetDirectoryName($file))
while ($folder) {
    if ($folder.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Doğrudan bir klasör seçin.' }
    $folder = $folder.Parent
}
$local = $env:PGHOST -in @('localhost','127.0.0.1','::1')
if ($env:PGUSER -cne 'finbudget_migrator' -or $env:PGDATABASE -cnotin @('finbudget','finbudget_automated_test') -or
    $env:PGSERVICE -or $env:PGHOSTADDR -or !$env:PGHOST -or (!$local -and (
        $env:PGDATABASE -cne 'finbudget' -or $env:PGHOST -ne $env:FINBUDGET_MANAGED_HOST -or
        [Uri]::CheckHostName($env:PGHOST) -ne 'Dns' -or $env:PGSSLMODE -cne 'verify-full' -or !$env:PGSSLROOTCERT))) {
    throw 'FinBudget geçiş rolünü ve veritabanı bağlantı ayarlarını kontrol edin.'
}
$sql = @'
BEGIN READ ONLY;
SET LOCAL search_path=pg_catalog;
WITH calendar AS (SELECT (now() AT TIME ZONE 'Europe/Istanbul')::date AS today)
SELECT to_char(today,'YYYY-MM-DD'), coalesce(json_agg(json_build_array(today-day,feature,uses::text))
    FILTER (WHERE day IS NOT NULL),'[]'::json)
FROM calendar LEFT JOIN public.feature_usage ON day BETWEEN today-89 AND today
GROUP BY today;
COMMIT;
'@
$data = $sql | psql -X -qAt -w -v ON_ERROR_STOP=1
if ($data -isnot [string] -or $data -cnotmatch '^([0-9]{4}-[0-9]{2}-[0-9]{2})\|([0-9a-z_\[\]", ]+)$') {
    throw 'Rapor verisi alınamadı.'
}
$date = $Matches[1]
$counts = $Matches[2]
foreach ($row in (ConvertFrom-Json -InputObject $counts -NoEnumerate)) {
    if ($row.Count -ne 3 -or $row[0] -isnot [long] -or $row[0] -notin 0..89 -or
        $row[1] -cnotmatch '^[a-z_]+$' -or $row[2] -cnotmatch '^[0-9]+$') {
        throw 'Geçersiz sayaç verisi.'
    }
}
$template = Get-Content -LiteralPath "$PSScriptRoot/feature-usage.html" -Raw -Encoding utf8
$html = $template.Replace('__TODAY__',$date).Replace('__COUNTS__',$counts)
$stream = [IO.File]::Open($file,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
try { $stream.Write([Text.Encoding]::UTF8.GetBytes($html)) } finally { $stream.Dispose() }
Write-Output $file
