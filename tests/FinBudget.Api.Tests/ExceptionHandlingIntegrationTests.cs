using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;

namespace FinBudget.Api.Tests;

public class ExceptionHandlingIntegrationTests
{
    [Fact]
    public async Task UnhandledException_ReturnsProblemDetails()
    {
        await using var factory =
            new CustomWebApplicationFactory();

        await using var testFactory =
            factory.WithWebHostBuilder(builder =>
            {
                builder.ConfigureServices(services =>
                {
                    services.AddSingleton<IStartupFilter,
                        ExceptionTestStartupFilter>();
                });
            });

        var client = testFactory.CreateClient();

        var response = await client.GetAsync("/test/exception");

        Assert.Equal(
            HttpStatusCode.InternalServerError,
            response.StatusCode
        );

        Assert.Equal(
            "application/problem+json",
            response.Content.Headers.ContentType?.MediaType
        );

        var problem =
            await response.Content.ReadFromJsonAsync<JsonElement>();

        Assert.Equal(
            500,
            problem.GetProperty("status").GetInt32()
        );

        Assert.DoesNotContain(
            "Sensitive test exception",
            problem.GetRawText()
        );
    }

    private class ExceptionTestStartupFilter : IStartupFilter
    {
        public Action<IApplicationBuilder> Configure(
            Action<IApplicationBuilder> next)
        {
            return app =>
            {
                next(app);

                app.Run(context =>
                {
                    throw new InvalidOperationException(
                        "Sensitive test exception"
                    );
                });
            };
        }
    }
}
