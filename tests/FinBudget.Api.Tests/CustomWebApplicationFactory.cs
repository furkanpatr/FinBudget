using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace FinBudget.Api.Tests;

public class CustomWebApplicationFactory
    : WebApplicationFactory<Program>
{
    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        // Each test host owns its keys and never touches the developer's key ring.
        builder.ConfigureServices(services =>
            services.AddDataProtection().UseEphemeralDataProtectionProvider());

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
                ["ConnectionStrings:DefaultConnection"] = connectionString
            });
        });
    }
}
