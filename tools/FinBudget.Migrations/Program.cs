using Npgsql;
using FinBudget.Migrations;

var connectionString =
    Environment.GetEnvironmentVariable("FINBUDGET_MIGRATIONS_CONNECTION");

if (string.IsNullOrWhiteSpace(connectionString))
{
    Console.Error.WriteLine("Migration bağlantı bilgisi bulunamadı.");
    return 1;
}

NpgsqlConnectionStringBuilder connectionOptions;
try
{
    connectionOptions = new NpgsqlConnectionStringBuilder(connectionString);
    if (Environment.GetEnvironmentVariable("FINBUDGET_DB_PASSWORD") is { } password)
    {
        if (password.Length == 0)
            throw new ArgumentException();
        connectionOptions.Password = password;
        connectionString = connectionOptions.ConnectionString;
    }
}
catch (Exception exception) when (exception is ArgumentException or FormatException or OverflowException)
{
    Console.Error.WriteLine("Migration bağlantı bilgisi geçersiz.");
    return 1;
}

var databaseName = connectionOptions.Database ?? string.Empty;

var isLocalHost =
connectionOptions.Host is "localhost" or "127.0.0.1";

var isDockerHost =
connectionOptions.Host == "db" &&
Environment.GetEnvironmentVariable("FINBUDGET_ALLOW_DOCKER_DB") == "YES";

// Remote runs require an independently pinned direct endpoint and the restricted schema owner.
var managedHost = Environment.GetEnvironmentVariable("FINBUDGET_MANAGED_HOST");
var isManagedHost =
    !string.IsNullOrWhiteSpace(managedHost) &&
    managedHost.Contains('.') &&
    Uri.CheckHostName(managedHost) == UriHostNameType.Dns &&
    string.Equals(connectionOptions.Host, managedHost, StringComparison.OrdinalIgnoreCase) &&
    connectionOptions.SslMode == SslMode.VerifyFull &&
    connectionOptions.Username == "finbudget_migrator" &&
    databaseName == "finbudget";

if (managedHost is not null ? !isManagedHost : !isLocalHost && !isDockerHost)
{
    Console.Error.WriteLine("Migration hedef sunucusuna izin verilmedi.");
    return 1;
}

var isTestDatabase =
    databaseName == "finbudget_automated_test";

var isMainDatabaseAuthorized =
    databaseName == "finbudget" &&
    Environment.GetEnvironmentVariable("FINBUDGET_ALLOW_MAIN_DB") == "YES";

if (!isTestDatabase && !isMainDatabaseAuthorized)
{
    Console.Error.WriteLine("İzin verilmeyen hedef veritabanı.");
    return 1;
}

try
{
    var key = Environment.GetEnvironmentVariable("FINBUDGET_PROFILE_KEY");
    var cipher = key is null && isTestDatabase ? null : new FinBudget.Api.Helpers.ProfileCipher(key);
    var result = MigrationRunner.Run(connectionString);
    if (!result.Successful)
    {
        Console.Error.WriteLine("Migration başarısız oldu.");
        return 1;
    }

    if (cipher != null)
        ProfileUpgrade.Run(connectionString, cipher, Environment.GetEnvironmentVariable("FINBUDGET_CONVERT_PROFILES")=="YES");
    Console.WriteLine($"Migration başarıyla tamamlandı. Uygulanan script: {result.Scripts.Count()}");
    return 0;
}
catch (System.Security.Cryptography.CryptographicException)
{
    Console.Error.WriteLine("Profil anahtarı veya kayıt bütünlüğü doğrulanamadı.");
    return 1;
}
catch (InvalidOperationException exception)
{
    Console.Error.WriteLine(exception.Message);
    return 1;
}
catch (PostgresException exception) when (exception.SqlState == PostgresErrorCodes.InvalidCatalogName)
{
    Console.Error.WriteLine("Hedef veritabanı bulunamadı. Önce yönetici hesabıyla oluşturun.");
    return 1;
}
catch (NpgsqlException)
{
    Console.Error.WriteLine("Migration bağlantısı veya veritabanı işlemi başarısız oldu.");
    return 1;
}
