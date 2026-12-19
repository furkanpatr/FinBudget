using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace FinBudget.Api.Tests;

public class LoggingIntegrationTests
{
    [Fact]
    public async Task Register_WithDatabaseError_LogsSafeError()
    {
        const string sensitiveMarker = "SensitiveTestValue";

        using var logProvider = new TestLogProvider();

        await using var factory =
            new CustomWebApplicationFactory();

        await using var testFactory =
            factory.WithWebHostBuilder(builder =>
            {
                builder.ConfigureAppConfiguration((context, config) =>
                {
                    config.AddInMemoryCollection(
                        new Dictionary<string, string?>
                        {
                            ["ConnectionStrings:DefaultConnection"] =
                                $"Host=localhost;Port={sensitiveMarker}"
                        }
                    );
                });

                builder.ConfigureServices(services =>
                {
                    services.AddSingleton<ILoggerProvider>(logProvider);
                });
            });

        var client = testFactory.CreateClient();

        var request = new
        {
            name = "Logging",
            surname = "Test",
            email = $"logging-{Guid.NewGuid()}@example.com",
            phone = "5551112233",
            password = TestAuthHelper.TestPassword
        };

        var response = await client.PostAsJsonAsync(
            "/api/auth/register",
            request
        );

        Assert.Equal(
            HttpStatusCode.InternalServerError,
            response.StatusCode
        );

        var log = Assert.Single(
            logProvider.Entries,
            entry =>
                entry.Category == "AuthEndpoints" &&
                entry.Level == LogLevel.Error
        );

        Assert.Contains(
            "User registration failed.",
            log.Message
        );

        Assert.Contains("ExceptionType:", log.Message);

        Assert.DoesNotContain(sensitiveMarker, log.Message);
        Assert.DoesNotContain(request.email, log.Message);
        Assert.DoesNotContain(request.password, log.Message);

        Assert.Null(log.Exception);

        var responseBody =
            await response.Content.ReadAsStringAsync();

        Assert.DoesNotContain(sensitiveMarker, responseBody);
    }

    private sealed record LogEntry(
        string Category,
        LogLevel Level,
        string Message,
        Exception? Exception
    );

    private sealed class TestLogProvider : ILoggerProvider
    {
        public ConcurrentQueue<LogEntry> Entries { get; } = new();

        public ILogger CreateLogger(string categoryName)
        {
            return new TestLogger(categoryName, Entries);
        }

        public void Dispose() { }
    }

    private sealed class TestLogger : ILogger
    {
        private readonly string _category;
        private readonly ConcurrentQueue<LogEntry> _entries;

        public TestLogger(
            string category,
            ConcurrentQueue<LogEntry> entries)
        {
            _category = category;
            _entries = entries;
        }

        public IDisposable? BeginScope<TState>(TState state)
            where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel)
        {
            return logLevel == LogLevel.Error;
        }

        public void Log<TState>(
            LogLevel logLevel,
            EventId eventId,
            TState state,
            Exception? exception,
            Func<TState, Exception?, string> formatter)
        {
            if (!IsEnabled(logLevel))
                return;

            _entries.Enqueue(new LogEntry(
                _category,
                logLevel,
                formatter(state, exception),
                exception
            ));
        }
    }
}
