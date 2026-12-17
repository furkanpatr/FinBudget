$ErrorActionPreference = "Stop"

$testDatabase = "finbudget_automated_test"
$projectRoot = Split-Path -Parent $PSScriptRoot
$previousTestConnection = $env:FINBUDGET_TEST_CONNECTION
$previousTestMigrationsConnection = $env:FINBUDGET_TEST_MIGRATIONS_CONNECTION
$previousMigrationsConnection = $env:FINBUDGET_MIGRATIONS_CONNECTION
$previousAllowMainDb = $env:FINBUDGET_ALLOW_MAIN_DB
$previousAllowDockerDb = $env:FINBUDGET_ALLOW_DOCKER_DB
$deploymentSettings = @{}

try {
    # Aynı terminaldeki Compose ayarları testlere taşınmamalı.
    foreach ($key in "FINBUDGET_DB_PASSWORD", "FINBUDGET_POSTGRES_PASSWORD", "FINBUDGET_MIGRATOR_PASSWORD",
                      "FINBUDGET_RUNTIME_PASSWORD", "ConnectionStrings__DefaultConnection") {
        $deploymentSettings[$key] = [Environment]::GetEnvironmentVariable($key, "Process")
        [Environment]::SetEnvironmentVariable($key, $null, "Process")
    }
    $env:FINBUDGET_TEST_MIGRATIONS_CONNECTION = $null
    $env:FINBUDGET_MIGRATIONS_CONNECTION = $null
    $fromUserSecrets = [string]::IsNullOrEmpty($previousTestConnection)
    $connectionString = $previousTestConnection

    if ($fromUserSecrets) {
        $lines = @(dotnet user-secrets list --project (Join-Path $projectRoot "FinBudget.Api.csproj") 2>$null)
        $exitCode = $LASTEXITCODE

        if ($exitCode -ne 0) {
            throw "User Secrets okunamadi! ExitCode: $exitCode"
        }

        $line = $lines |
            Where-Object { $_.StartsWith("ConnectionStrings:DefaultConnection = ") } |
            Select-Object -First 1

        if (-not $line) {
            throw "FINBUDGET_TEST_CONNECTION veya yerel User Secrets baglantisi gerekli!"
        }

        $connectionString = ($line -split " = ", 2)[1]
    }

    function Get-ValidatedTestTarget {
        param([string]$Value, [string]$Label)

        if ([string]::IsNullOrWhiteSpace($Value)) {
            throw "$Label baglantisi gecersiz!"
        }

        $builder = [System.Data.Common.DbConnectionStringBuilder]::new()
        try {
            $builder.set_ConnectionString($Value)
        }
        catch {
            throw "$Label baglantisi gecersiz!"
        }

        # Npgsql bağlantı seçeneklerinin eş anlamlı adlarla değiştirilmesini önlüyoruz.
        if ($builder.ContainsKey("Server") -or $builder.ContainsKey("DB")) {
            throw "$Label baglantisinda Host ve Database anahtarlarini kullanin!"
        }

        if (-not $builder.ContainsKey("Host") -or
            $builder.get_Item("Host") -cnotin @("localhost", "127.0.0.1")) {
            throw "$Label sunucusu localhost veya 127.0.0.1 olmali!"
        }

        $port = 5432
        if ($builder.ContainsKey("Port")) {
            $parsedPort = 0
            if (-not [int]::TryParse([string]$builder.get_Item("Port"), [ref]$parsedPort) -or
                $parsedPort -lt 1 -or $parsedPort -gt 65535) {
                throw "$Label port degeri gecersiz!"
            }
            $port = $parsedPort
        }

        [pscustomobject]@{
            Builder = $builder
            Host = [string]$builder.get_Item("Host")
            Port = $port
            Database = if ($builder.ContainsKey("Database")) { [string]$builder.get_Item("Database") } else { $null }
            ConnectionString = $builder.get_ConnectionString()
        }
    }

    $runtimeTarget = Get-ValidatedTestTarget $connectionString "Test veritabani"

    # Yalnızca doğrulanmış yerel User Secrets bağlantısında veritabanı adı değişebilir.
    if ($fromUserSecrets) {
        $runtimeTarget.Builder.set_Item("Database", $testDatabase)
        $runtimeTarget.Database = $testDatabase
        $runtimeTarget.ConnectionString = $runtimeTarget.Builder.get_ConnectionString()
    }

    if ($runtimeTarget.Database -cne $testDatabase) {
        throw "Test veritabani finbudget_automated_test olmali!"
    }

    if ([string]::IsNullOrEmpty($previousTestMigrationsConnection)) {
        $migrationTarget = $runtimeTarget
    }
    else {
        $migrationTarget = Get-ValidatedTestTarget $previousTestMigrationsConnection "Test migration veritabani"
        if ($migrationTarget.Database -cne $testDatabase) {
            throw "Test migration veritabani finbudget_automated_test olmali!"
        }
        if ($migrationTarget.Host -cne $runtimeTarget.Host -or
            $migrationTarget.Port -ne $runtimeTarget.Port) {
            throw "Test ve migration baglantilari ayni host ve portu kullanmali!"
        }
    }

    $env:FINBUDGET_MIGRATIONS_CONNECTION = $migrationTarget.ConnectionString

    # Bağlantı farklı yorumlansa bile ana veritabanına geçiş izni verme.
    $env:FINBUDGET_ALLOW_MAIN_DB = $null
    $env:FINBUDGET_ALLOW_DOCKER_DB = $null

    # Şema değişiklikleri için yalnızca geçiş hesabını kullan.
    $env:FINBUDGET_TEST_CONNECTION = $null
    dotnet run --project (Join-Path $projectRoot "tools/FinBudget.Migrations/FinBudget.Migrations.csproj")

    if ($LASTEXITCODE -ne 0) {
        throw "Migration basarisiz oldu!"
    }

    # Testlere yalnızca API hesabının bilgilerini aktar.
    $env:FINBUDGET_TEST_CONNECTION = $runtimeTarget.ConnectionString
    $env:FINBUDGET_MIGRATIONS_CONNECTION = $null
    dotnet test (Join-Path $projectRoot "tests/FinBudget.Api.Tests/FinBudget.Api.Tests.csproj")

    if ($LASTEXITCODE -ne 0) {
        throw "Integration testleri basarisiz oldu!"
    }
}
finally {
    foreach ($key in $deploymentSettings.Keys) {
        [Environment]::SetEnvironmentVariable($key, $deploymentSettings[$key], "Process")
    }
    $env:FINBUDGET_TEST_CONNECTION = $previousTestConnection
    $env:FINBUDGET_TEST_MIGRATIONS_CONNECTION = $previousTestMigrationsConnection
    $env:FINBUDGET_MIGRATIONS_CONNECTION = $previousMigrationsConnection
    $env:FINBUDGET_ALLOW_MAIN_DB = $previousAllowMainDb
    $env:FINBUDGET_ALLOW_DOCKER_DB = $previousAllowDockerDb
}
