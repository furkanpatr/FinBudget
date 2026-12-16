using Npgsql;

namespace FinBudget.Api.Tests;

public class TestDatabaseConnectionTests
{
    [Theory]
    [InlineData("localhost")]
    [InlineData("127.0.0.1")]
    public void ExplicitConnection_AcceptsOnlyTheTestTarget(string host)
    {
        var connection = new NpgsqlConnectionStringBuilder(
            TestDatabaseConnection.Resolve(
                $"Host={host};Database=finbudget_automated_test;Username=test",
                () => throw new InvalidOperationException("Unexpected fallback")
            )
        );

        Assert.Equal(host, connection.Host);
        Assert.Equal("finbudget_automated_test", connection.Database);
        Assert.Equal("test", connection.Username);
    }

    [Theory]
    [InlineData("localhost", "finbudget")]
    [InlineData("localhost", "")]
    [InlineData("localhost", "FinBudget_automated_test")]
    [InlineData("db", "finbudget_automated_test")]
    [InlineData("remote.example", "finbudget_automated_test")]
    [InlineData("localhost,remote.example", "finbudget_automated_test")]
    [InlineData("::1", "finbudget_automated_test")]
    [InlineData("", "finbudget_automated_test")]
    public void ExplicitConnection_RejectsUnsafeTargetsWithoutFallback(
        string host,
        string database
    )
    {
        const string marker = "SensitiveTestValue";
        var fallbackRead = false;
        var error = Assert.Throws<InvalidOperationException>(
            () => TestDatabaseConnection.Resolve(
                $"Host={host};Database={database};Password={marker}",
                () =>
                {
                    fallbackRead = true;
                    return null;
                }
            )
        );

        Assert.False(fallbackRead);
        Assert.DoesNotContain(marker, error.ToString());
    }

    [Theory]
    [InlineData(null, "localhost")]
    [InlineData("", "127.0.0.1")]
    public void LocalUserSecretsFallback_UsesAutomatedTestDatabase(
        string? explicitConnection,
        string host
    )
    {
        var connection = new NpgsqlConnectionStringBuilder(
            TestDatabaseConnection.Resolve(
                explicitConnection,
                () => $"Host={host};Database=finbudget;Port=5433;Username=test"
            )
        );

        Assert.Equal(host, connection.Host);
        Assert.Equal("finbudget_automated_test", connection.Database);
        Assert.Equal(5433, connection.Port);
    }

    [Theory]
    [InlineData("Host=remote.example;Database=finbudget")]
    [InlineData("Host=localhost,remote.example;Database=finbudget")]
    [InlineData("Host=db;Database=finbudget")]
    [InlineData(null)]
    public void UserSecretsFallback_RejectsUnsafeOrMissingTargets(string? secret)
    {
        Assert.Throws<InvalidOperationException>(
            () => TestDatabaseConnection.Resolve(null, () => secret)
        );
    }

    [Theory]
    [InlineData("Host=localhost;Server=remote.example;Database=finbudget_automated_test")]
    [InlineData("Host=localhost;Database=finbudget_automated_test;DB=finbudget")]
    public void TargetAliases_CannotOverrideValidatedKeys(string connection)
    {
        Assert.Throws<InvalidOperationException>(
            () => TestDatabaseConnection.Resolve(connection, () => null)
        );
    }

    [Fact]
    public void MalformedConnection_DoesNotLeakParserDetails()
    {
        const string marker = "SensitiveTestValue";
        var error = Assert.Throws<InvalidOperationException>(
            () => TestDatabaseConnection.Resolve(
                $"Host=localhost;Database=finbudget_automated_test;Port={marker}",
                () => null
            )
        );

        Assert.DoesNotContain(marker, error.ToString());
        Assert.Null(error.InnerException);
    }
}
