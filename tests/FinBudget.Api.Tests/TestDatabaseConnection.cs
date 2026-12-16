using System.Data.Common;
using Npgsql;

namespace FinBudget.Api.Tests;

internal static class TestDatabaseConnection
{
    internal const string DatabaseName = "finbudget_automated_test";

    internal static string Resolve(
        string? explicitConnection,
        Func<string?> readUserSecrets
    )
    {
        var fromUserSecrets = string.IsNullOrEmpty(explicitConnection);
        string? connectionString;
        try
        {
            connectionString = fromUserSecrets
                ? readUserSecrets()
                : explicitConnection;
        }
        catch (Exception)
        {
            throw new InvalidOperationException(
                "The local User Secrets connection could not be read."
            );
        }

        if (string.IsNullOrWhiteSpace(connectionString))
            throw new InvalidOperationException(
                "Set FINBUDGET_TEST_CONNECTION or a local User Secrets DefaultConnection."
            );

        NpgsqlConnectionStringBuilder connection;
        try
        {
            var keys = new DbConnectionStringBuilder
            {
                ConnectionString = connectionString
            };
            if (keys.ContainsKey("Server") || keys.ContainsKey("DB"))
                throw new ArgumentException();

            connection = new NpgsqlConnectionStringBuilder(connectionString);
        }
        catch (Exception)
        {
            // Parser exceptions can contain pieces of the supplied connection string.
            throw new InvalidOperationException(
                "The integration test connection string is invalid."
            );
        }

        if (connection.Host is not ("localhost" or "127.0.0.1"))
            throw new InvalidOperationException(
                "Integration tests require Host=localhost or 127.0.0.1."
            );

        // Only the trusted local development fallback may change the database.
        if (fromUserSecrets)
            connection.Database = DatabaseName;

        if (connection.Database != DatabaseName)
            throw new InvalidOperationException(
                "Integration tests require Database=finbudget_automated_test."
            );

        return connection.ConnectionString;
    }
}
