$ErrorActionPreference = "Stop"

$previousConnection = $env:FINBUDGET_MIGRATIONS_CONNECTION
$connection = [System.Data.Common.DbConnectionStringBuilder]::new()
$testDatabase = "finbudget_automated_test"

if ([string]::IsNullOrWhiteSpace($previousConnection)) {
    $line = dotnet user-secrets list --project FinBudget.Api.csproj |
        Where-Object { $_.StartsWith("ConnectionStrings:DefaultConnection = ") } |
        Select-Object -First 1

    if ($LASTEXITCODE -ne 0 -or -not $line) {
        throw "User Secrets baglantisi bulunamadi!"
    }

    $connection.set_ConnectionString(($line -split " = ", 2)[1])
    $connection.set_Item("Database", $testDatabase)
}
else {
    $connection.set_ConnectionString($previousConnection)

    if (-not $connection.ContainsKey("Database") -or $connection.get_Item("Database") -cne $testDatabase) {
        throw "Test veritabani baglantisi bulunamadi!"
    }
}

try {
    $env:FINBUDGET_MIGRATIONS_CONNECTION = $connection.get_ConnectionString()

    dotnet run --project tools/FinBudget.Migrations/FinBudget.Migrations.csproj

    if ($LASTEXITCODE -ne 0) {
        throw "Migration basarisiz oldu!"
    }

    dotnet test tests/FinBudget.Api.Tests/FinBudget.Api.Tests.csproj

    if ($LASTEXITCODE -ne 0) {
        throw "Integration testleri basarisiz oldu!"
    }
}
finally {
    $env:FINBUDGET_MIGRATIONS_CONNECTION = $previousConnection
}
