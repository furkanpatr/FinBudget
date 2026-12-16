$ErrorActionPreference = "Stop"

$runnerPath = Join-Path $PSScriptRoot "run-integration-tests.ps1"
$environmentNames = @(
    "FINBUDGET_DB_PASSWORD",
    "FINBUDGET_POSTGRES_PASSWORD",
    "FINBUDGET_MIGRATOR_PASSWORD",
    "FINBUDGET_RUNTIME_PASSWORD",
    "ConnectionStrings__DefaultConnection",
    "FINBUDGET_TEST_CONNECTION",
    "FINBUDGET_TEST_MIGRATIONS_CONNECTION",
    "FINBUDGET_MIGRATIONS_CONNECTION",
    "FINBUDGET_ALLOW_MAIN_DB",
    "FINBUDGET_ALLOW_DOCKER_DB"
)
$originalEnvironment = @{}
foreach ($name in $environmentNames) {
    $originalEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, "Process")
}

$script:dotnetCalls = [System.Collections.Generic.List[object]]::new()
$script:mockExitCodes = @{ run = 0; test = 0 }

function dotnet {
    if ($env:FINBUDGET_DB_PASSWORD -or $env:FINBUDGET_POSTGRES_PASSWORD -or $env:FINBUDGET_MIGRATOR_PASSWORD -or
        $env:FINBUDGET_RUNTIME_PASSWORD -or $env:ConnectionStrings__DefaultConnection) {
        throw "Deployment credentials leaked into a child process."
    }
    $arguments = @($args | ForEach-Object { [string]$_ })
    if ($arguments -contains "run") {
        $kind = "run"
    }
    elseif ($arguments -contains "test") {
        $kind = "test"
    }
    else {
        throw "Unexpected mocked dotnet command."
    }

    $script:dotnetCalls.Add([pscustomobject]@{
        Kind = $kind
        Arguments = $arguments
        TestConnection = $env:FINBUDGET_TEST_CONNECTION
        TestMigrationsConnection = $env:FINBUDGET_TEST_MIGRATIONS_CONNECTION
        MigrationsConnection = $env:FINBUDGET_MIGRATIONS_CONNECTION
        AllowMainDb = $env:FINBUDGET_ALLOW_MAIN_DB
        AllowDockerDb = $env:FINBUDGET_ALLOW_DOCKER_DB
    })
    $global:LASTEXITCODE = $script:mockExitCodes[$kind]
}

function Assert-Equal {
    param([object]$Actual, [object]$Expected, [string]$Message)
    if (($null -eq $Actual -and [string]::IsNullOrEmpty([string]$Expected)) -or
        ($null -eq $Expected -and [string]::IsNullOrEmpty([string]$Actual))) {
        return
    }
    if ($Actual -cne $Expected) {
        throw $Message
    }
}

function Assert-RestoredEnvironment {
    foreach ($name in $environmentNames) {
        Assert-Equal ([Environment]::GetEnvironmentVariable($name, "Process")) $script:expectedEnvironment[$name] "Environment variable $name was not restored."
    }
}

function Invoke-RunnerExpectingFailure {
    param([string]$Label)
    $failed = $false
    try {
        . $runnerPath
    }
    catch {
        $failed = $true
    }
    if (-not $failed) {
        throw "$Label should have failed."
    }
}

try {
    # Use synthetic values only; this test never resolves User Secrets or calls a real dotnet process.
    $script:expectedEnvironment = @{
        FINBUDGET_DB_PASSWORD = "synthetic-service"
        FINBUDGET_POSTGRES_PASSWORD = "synthetic-admin"
        FINBUDGET_MIGRATOR_PASSWORD = "synthetic-migrator"
        FINBUDGET_RUNTIME_PASSWORD = "synthetic-runtime"
        ConnectionStrings__DefaultConnection = "synthetic-default"
        FINBUDGET_TEST_CONNECTION = "Host=localhost;Database=finbudget_automated_test;Username=synthetic;Password=synthetic"
        FINBUDGET_TEST_MIGRATIONS_CONNECTION = "Host=localhost;Port=5432;Database=finbudget_automated_test;Username=migrator;Password=synthetic"
        FINBUDGET_MIGRATIONS_CONNECTION = "Host=localhost;Database=prior_migration;Username=synthetic;Password=synthetic"
        FINBUDGET_ALLOW_MAIN_DB = "prior-main"
        FINBUDGET_ALLOW_DOCKER_DB = "prior-docker"
    }

    # Invalid host and invalid database must stop before migration or test commands.
    foreach ($badConnection in @(
        "Host=example.invalid;Database=finbudget_automated_test;Username=synthetic;Password=synthetic",
        "Host=localhost;Database=finbudget;Username=synthetic;Password=synthetic",
        "Host=localhost;Database=finbudget_automated_test;DB=finbudget",
        "Host=localhost;Server=example.invalid;Database=finbudget_automated_test",
        "Host=localhost;Port=not-a-port;Database=finbudget_automated_test;Username=synthetic;Password=synthetic"
    )) {
        foreach ($name in $environmentNames) {
            [Environment]::SetEnvironmentVariable($name, $script:expectedEnvironment[$name], "Process")
        }
        $env:FINBUDGET_TEST_CONNECTION = $badConnection
        $script:expectedEnvironment.FINBUDGET_TEST_CONNECTION = $badConnection
        $script:dotnetCalls.Clear()
        Invoke-RunnerExpectingFailure "Invalid connection"
        Assert-Equal $script:dotnetCalls.Count 0 "Invalid connection reached dotnet."
        Assert-RestoredEnvironment
    }

    # An invalid independent migration target, or one that differs from runtime target, must stop before dotnet.
    $migrationConnections = @(
        "Host=localhost;Port=invalid;Database=finbudget_automated_test;Username=migrator;Password=synthetic",
        "Host=localhost;Server=example.invalid;Database=finbudget_automated_test",
        "Host=localhost;DB=finbudget_automated_test",
        "Host=127.0.0.1;Database=finbudget_automated_test;Username=migrator;Password=synthetic",
        "Host=localhost;Port=5433;Database=finbudget_automated_test;Username=migrator;Password=synthetic",
        "Host=localhost;Port=5432;Database=finbudget;Username=migrator;Password=synthetic"
    )
    $script:expectedEnvironment.FINBUDGET_TEST_CONNECTION = "Host=localhost;Database=finbudget_automated_test;Username=synthetic;Password=synthetic"
    foreach ($badMigrationConnection in $migrationConnections) {
        foreach ($name in $environmentNames) {
            [Environment]::SetEnvironmentVariable($name, $script:expectedEnvironment[$name], "Process")
        }
        $env:FINBUDGET_TEST_MIGRATIONS_CONNECTION = $badMigrationConnection
        $script:expectedEnvironment.FINBUDGET_TEST_MIGRATIONS_CONNECTION = $badMigrationConnection
        $script:dotnetCalls.Clear()
        Invoke-RunnerExpectingFailure "Invalid migration connection"
        Assert-Equal $script:dotnetCalls.Count 0 "Invalid migration connection reached dotnet."
        Assert-RestoredEnvironment
    }

    # A migration failure restores all variables and prevents the test command.
    $script:expectedEnvironment.FINBUDGET_TEST_CONNECTION = "Host=localhost;Database=finbudget_automated_test;Username=synthetic;Password=synthetic"
    $script:expectedEnvironment.FINBUDGET_TEST_MIGRATIONS_CONNECTION = "Host=localhost;Port=5432;Database=finbudget_automated_test;Username=migrator;Password=synthetic"
    foreach ($name in $environmentNames) {
        [Environment]::SetEnvironmentVariable($name, $script:expectedEnvironment[$name], "Process")
    }
    $script:dotnetCalls.Clear()
    $script:mockExitCodes = @{ run = 17; test = 0 }
    Invoke-RunnerExpectingFailure "Migration failure"
    Assert-Equal $script:dotnetCalls.Count 1 "Migration failure should stop before tests."
    Assert-Equal $script:dotnetCalls[0].Kind "run" "Migration failure called an unexpected command."
    Assert-Equal $script:dotnetCalls[0].TestConnection $null "Runtime connection leaked into migration."
    Assert-Equal $script:dotnetCalls[0].TestMigrationsConnection $null "Migration input variable leaked into migration."
    Assert-RestoredEnvironment

    # A test failure also restores all variables.
    foreach ($name in $environmentNames) {
        [Environment]::SetEnvironmentVariable($name, $script:expectedEnvironment[$name], "Process")
    }
    $script:dotnetCalls.Clear()
    $script:mockExitCodes = @{ run = 0; test = 23 }
    Invoke-RunnerExpectingFailure "Test failure"
    Assert-Equal $script:dotnetCalls.Count 2 "Test failure should run migration and tests."
    Assert-Equal $script:dotnetCalls[1].Kind "test" "Test failure did not reach the test command."
    Assert-Equal $script:dotnetCalls[1].TestConnection "host=localhost;database=finbudget_automated_test;username=synthetic;password=synthetic" "Tests did not receive the runtime connection."
    Assert-Equal $script:dotnetCalls[1].TestMigrationsConnection $null "Migration input variable leaked into tests."
    Assert-RestoredEnvironment

    # Success exercises both calls and verifies the connection is passed only where expected.
    foreach ($name in $environmentNames) {
        [Environment]::SetEnvironmentVariable($name, $script:expectedEnvironment[$name], "Process")
    }
    $script:dotnetCalls.Clear()
    $script:mockExitCodes = @{ run = 0; test = 0 }
    . $runnerPath
    Assert-Equal $script:dotnetCalls.Count 2 "Success should run migration and tests."
    Assert-Equal $script:dotnetCalls[0].Kind "run" "Migration command was not first."
    Assert-Equal $script:dotnetCalls[0].AllowMainDb $null "Main database permission leaked into migration."
    Assert-Equal $script:dotnetCalls[0].AllowDockerDb $null "Docker database permission leaked into migration."
    Assert-Equal $script:dotnetCalls[0].MigrationsConnection "host=localhost;port=5432;database=finbudget_automated_test;username=migrator;password=synthetic" "Migration did not receive the validated independent migration connection."
    Assert-Equal $script:dotnetCalls[0].TestConnection $null "Runtime connection leaked into migration."
    Assert-Equal $script:dotnetCalls[0].TestMigrationsConnection $null "Migration input variable leaked into migration."
    Assert-Equal $script:dotnetCalls[1].Kind "test" "Test command was not second."
    Assert-Equal $script:dotnetCalls[1].TestConnection "host=localhost;database=finbudget_automated_test;username=synthetic;password=synthetic" "Tests did not receive the validated test connection."
    Assert-Equal $script:dotnetCalls[1].MigrationsConnection $null "Migration connection should be cleared before tests."
    Assert-Equal $script:dotnetCalls[1].TestMigrationsConnection $null "Migration input variable leaked into tests."
    Assert-RestoredEnvironment

    # With no separate migration credential, legacy runs continue to use the validated runtime connection.
    foreach ($name in $environmentNames) {
        [Environment]::SetEnvironmentVariable($name, $script:expectedEnvironment[$name], "Process")
    }
    [Environment]::SetEnvironmentVariable("FINBUDGET_TEST_MIGRATIONS_CONNECTION", $null, "Process")
    $script:expectedEnvironment.FINBUDGET_TEST_MIGRATIONS_CONNECTION = $null
    $script:dotnetCalls.Clear()
    . $runnerPath
    Assert-Equal $script:dotnetCalls[0].MigrationsConnection "host=localhost;database=finbudget_automated_test;username=synthetic;password=synthetic" "Legacy migration connection fallback changed."
    Assert-RestoredEnvironment

    Write-Output "Integration runner mock regression checks passed."
}
finally {
    foreach ($name in $environmentNames) {
        [Environment]::SetEnvironmentVariable($name, $originalEnvironment[$name], "Process")
    }
}
