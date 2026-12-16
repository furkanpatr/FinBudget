using System.Net;
using FinBudget.Api.Middleware;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;

namespace FinBudget.Api.Tests;

public class PublicationBoundaryTests
{
    private static IConfigurationRoot Settings() =>
        new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Publication:Enabled"] = "true",
            ["Publication:Host"] = "finbudget.test",
            ["Publication:TrustedProxy"] = "172.30.249.2"
        }).Build();

    [Fact]
    public void LocalMode_DoesNotRequireProxy()
    {
        Assert.Null(PublicationBoundary.FromConfiguration(new ConfigurationBuilder().Build()));
        var settings = Settings();
        settings["Publication:Enabled"] = "false";
        Assert.Null(PublicationBoundary.FromConfiguration(settings));
    }

    [Theory]
    [InlineData("Publication:Enabled", "yes")]
    [InlineData("Publication:Host", "")]
    [InlineData("Publication:Host", "*")]
    [InlineData("Publication:Host", "https://finbudget.test")]
    [InlineData("Publication:Host", "a.test;b.test")]
    [InlineData("Publication:TrustedProxy", "0.0.0.0")]
    [InlineData("Publication:TrustedProxy", "172.30.249.0/29")]
    [InlineData("ASPNETCORE_FORWARDEDHEADERS_ENABLED", "true")]
    public void InvalidBoundary_StopsStartup(string key, string value)
    {
        var settings = Settings();
        settings[key] = value;
        Assert.Throws<InvalidOperationException>(() => PublicationBoundary.FromConfiguration(settings));
    }

    [Theory]
    [InlineData("172.30.249.2", "finbudget.test", "https", true)]
    [InlineData("::ffff:172.30.249.2", "FINBUDGET.test:443", "https", true)]
    [InlineData("172.30.249.4", "finbudget.test", "https", false)]
    [InlineData(null, "finbudget.test", "https", false)]
    [InlineData("172.30.249.2", "other.test", "https", false)]
    [InlineData("172.30.249.2", "finbudget.test:8080", "https", false)]
    [InlineData("172.30.249.2", "finbudget.test", "http", false)]
    [InlineData("172.30.249.2", "finbudget.test", null, false)]
    [InlineData("172.30.249.2", "finbudget.test", "https,http", false)]
    public async Task OnlyTrustedHttpsReachesApplication(string? peer, string host, string? proto, bool accepted)
    {
        var boundary = PublicationBoundary.FromConfiguration(Settings())!;
        var context = new DefaultHttpContext();
        var address = peer is null ? null : IPAddress.Parse(peer);
        context.Connection.RemoteIpAddress = address;
        context.Request.Headers.Host = host;
        context.Request.Headers["X-Forwarded-For"] = "172.30.249.2";
        context.Request.Headers["X-Forwarded-Host"] = "finbudget.test";
        if (proto is not null)
            context.Request.Headers["X-Forwarded-Proto"] = proto;
        var called = false;
        await boundary.InvokeAsync(context, current =>
        {
            called = true;
            Assert.True(current.Request.IsHttps);
            Assert.Equal(address, current.Connection.RemoteIpAddress);
            return Task.CompletedTask;
        });
        Assert.Equal(accepted, called);
        Assert.Equal(accepted ? 200 : 400, context.Response.StatusCode);
    }
}
