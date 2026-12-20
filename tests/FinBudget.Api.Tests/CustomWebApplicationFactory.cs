using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace FinBudget.Api.Tests;

public class CustomWebApplicationFactory
    : WebApplicationFactory<Program>
{
    private static int nextClient;
    private static readonly string ProfileKey = Convert.ToHexString(System.Security.Cryptography.RandomNumberGenerator.GetBytes(32));
    protected override void ConfigureClient(HttpClient client)
    {
        base.ConfigureClient(client);
        client.DefaultRequestHeaders.Add("X-Fixture-Peer", "fd00::" + Interlocked.Increment(ref nextClient).ToString("x"));
    }

    // TestServer has no remote socket. Give each synthetic client its own stable address.
    private sealed class FixturePeer : IStartupFilter
    {
        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
        {
            app.Use(async (context, proceed) =>
            {
                if (System.Net.IPAddress.TryParse(context.Request.Headers["X-Fixture-Peer"].ToString(), out var ip))
                    context.Connection.RemoteIpAddress = ip;
                await proceed();
            });
            next(app);
        };
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        // Testler geliştiricinin kayıtlı anahtarlarını kullanmamalı.
        builder.ConfigureServices(services =>
            {
                services.AddSingleton<IStartupFilter>(new FixturePeer());
                services.AddDataProtection().UseEphemeralDataProtectionProvider();
            });

        var connectionString = TestDatabaseConnection.Resolve(
            Environment.GetEnvironmentVariable("FINBUDGET_TEST_CONNECTION"),
            () => new ConfigurationBuilder()
                .AddUserSecrets<Program>(optional: true)
                .Build()
                .GetConnectionString("DefaultConnection")
        );

        builder.ConfigureAppConfiguration((context, config) =>
        {
            config.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Push:InMemory"] = "true",
                ["FINBUDGET_PROFILE_KEY"] = ProfileKey,
                ["ConnectionStrings:DefaultConnection"] = connectionString
            });
        });
    }
}
