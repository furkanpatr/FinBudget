using System.Net;
using FinBudget.Api.Services;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

namespace FinBudget.Api.Tests;

public class ManagedStorageTests
{
    [Fact]
    public void ManagedConnectionRequiresVerifiedHostAndRuntimeRole()
    {
        var config = new ConfigurationManager();
        Assert.Null(ManagedStorage.Resolve(config));
        config["FINBUDGET_MANAGED_HOST"] = "db.example.invalid";
        var options = new NpgsqlConnectionStringBuilder {
            Host="db.example.invalid", Database="finbudget", Username="finbudget_runtime", SslMode=SslMode.Require
        };
        string? Resolve()
        {
            config["ConnectionStrings:DefaultConnection"] = options.ConnectionString;
            return ManagedStorage.Resolve(config);
        }
        Assert.Throws<InvalidOperationException>(() => Resolve());
        options.SslMode = SslMode.VerifyFull;
        Assert.Equal(10, new NpgsqlConnectionStringBuilder(Resolve()).MaxPoolSize);
        options.Username = "finbudget_migrator";
        Assert.Throws<InvalidOperationException>(() => Resolve());
        options.Username = "finbudget_runtime";
        options.Host = "other.example.invalid";
        Assert.Throws<InvalidOperationException>(() => Resolve());
    }

    [Fact]
    public async Task PreviewLimitIsPerAccount()
    {
        await using var app = new CustomWebApplicationFactory();
        using var client = app.CreateClient();
        client.DefaultRequestHeaders.Authorization = new("Bearer", await TestAuthHelper.RegisterAndLoginAsync(client));
        async Task<HttpStatusCode> Preview() => (await client.PostAsync("/api/expense-imports/preview", null)).StatusCode;
        for (var i = 0; i < 10; i++) Assert.Equal(HttpStatusCode.UnsupportedMediaType, await Preview());
        Assert.Equal(HttpStatusCode.TooManyRequests, await Preview());
        client.DefaultRequestHeaders.Authorization = new("Bearer", await TestAuthHelper.RegisterAndLoginAsync(client));
        Assert.Equal(HttpStatusCode.UnsupportedMediaType, await Preview());
    }

    [Fact]
    public async Task RegistrySurvivesReconnectWithSameProtector()
    {
        await using var app = new CustomWebApplicationFactory();
        var services = app.Services;
        var config = services.GetRequiredService<IConfiguration>();
        var connection = TestDatabaseConnection.Resolve(config.GetConnectionString("DefaultConnection"), () => null);
        // Only synthetic data and disposable keys in finbudget_automated_test.
        ServiceProvider Provider()
        {
            var collection = new ServiceCollection();
            collection.AddDataProtection().SetApplicationName("TestRegistry")
                .AddKeyManagementOptions(o => o.XmlRepository = new PostgresKeyRepository(connection));
            return collection.BuildServiceProvider();
        }
        PushDevices Open(IServiceProvider scope) => new(scope.GetRequiredService<IDataProtectionProvider>(),
            services.GetRequiredService<IWebHostEnvironment>(), config, connection);
        using var first = Provider();
        var original = Open(first);
        var endpoint = "https://example.invalid/" + Guid.NewGuid();
        await using var db = new NpgsqlConnection(connection);
        await db.OpenAsync();
        await using (var tx = await db.BeginTransactionAsync())
        {
            Assert.True(original.Change(endpoint,42,owner:db));
            Assert.True(original.Snapshot(db).ContainsKey(endpoint));
            Assert.False(original.Snapshot().ContainsKey(endpoint));
            await tx.RollbackAsync();
        }
        Assert.False(original.Snapshot().ContainsKey(endpoint));
        Assert.True(original.Change(endpoint, 42));
        using var second = Provider();
        var restored = Open(second);
        Assert.Equal(original.PublicKey, restored.PublicKey);
        Assert.Equal(42, restored.Snapshot()[endpoint].UserId);
        var device=restored.Snapshot()[endpoint];
        await using (var tx = await db.BeginTransactionAsync())
        {
            restored.RemoveUser(42,db);
            Assert.False(restored.Snapshot(db).ContainsKey(endpoint));
            Assert.True(restored.IsCurrent(endpoint,device));
            await tx.RollbackAsync();
        }
        Assert.True(restored.IsCurrent(endpoint,device));
        await using (var tx = await db.BeginTransactionAsync())
        {
            Assert.True(restored.Change(endpoint,42,remove:true,owner:db));
            Assert.True(restored.IsCurrent(endpoint,device));
            await tx.CommitAsync();
        }
        Assert.False(restored.IsCurrent(endpoint,device));
        Assert.False(original.IsCurrent(endpoint,device));
        Assert.False(original.Change(endpoint,42,sent:new DateOnly(2026,1,1),expected:device));
        Assert.False(Open(first).Snapshot().ContainsKey(endpoint));
    }
}
