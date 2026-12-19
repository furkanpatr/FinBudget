using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using FinBudget.Api.Services;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;

namespace FinBudget.Api.Tests;

public class PushTests
{
    private const string Endpoint = "https://fcm.googleapis.com/fcm/send/synthetic-only-123456789";
    private sealed class FakePush : IPushDelivery
    {
        public List<string> Sent {get;} = [];
        public Action<string>? OnSend {get;set;}
        public HttpStatusCode Response {get;set;}=HttpStatusCode.Created;
        public Task<HttpStatusCode> SendAsync(string endpoint,CancellationToken ct)
        {
            Sent.Add(endpoint);
            OnSend?.Invoke(endpoint);
            return Task.FromResult(Response);
        }
    }

    [Theory]
    [InlineData("https://localhost/fcm/send/not-a-real-endpoint-123456789")]
    [InlineData("https://fcm.googleapis.com.other.example/fcm/send/123456789")]
    [InlineData("https://fcm.googleapis.com:8080/fcm/send/123456789")]
    [InlineData("http://fcm.googleapis.com/fcm/send/not-a-real-endpoint-123456789")]
    public void OnlyPushProviders(string endpoint) => Assert.False(BrowserPush.Allowed(endpoint));

    [Fact]
    public async Task TestPushIsOneShotAndDoesNotRegisterAccount()
    {
        await using var factory = new CustomWebApplicationFactory();
        var fake = new FakePush();
        using var app = factory.WithWebHostBuilder(b=>b.ConfigureServices(s=>s.AddSingleton<IPushDelivery>(fake)));
        using var client=app.CreateClient();
        var target=new {endpoint=Endpoint};
        Assert.Equal(HttpStatusCode.Unauthorized,(await client.PostAsJsonAsync("/api/push/enable",target)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest,(await client.PostAsJsonAsync("/api/push/test",new {endpoint="http://127.0.0.1"})).StatusCode);
        Assert.Equal(HttpStatusCode.Accepted,(await client.PostAsJsonAsync("/api/push/test",target)).StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests,(await client.PostAsJsonAsync("/api/push/test",target)).StatusCode);
        var scheduler=app.Services.GetRequiredService<PushScheduler>();
        var now=DateTimeOffset.UtcNow;
        await scheduler.TickAsync(now.AddSeconds(10),default);
        Assert.Empty(fake.Sent);
        await scheduler.TickAsync(now.AddSeconds(32),default);
        await scheduler.TickAsync(now.AddMinutes(5),default);
        Assert.Equal(Endpoint,Assert.Single(fake.Sent));
        var devices=app.Services.GetRequiredService<PushDevices>();
        Assert.Empty(devices.Snapshot());
        var authorization=devices.Authorization(new Uri(Endpoint),now,null);
        var jwt=authorization.Split(',')[0][2..].Split('.');
        var key=WebEncoders.Base64UrlDecode(devices.PublicKey);
        using var verify=ECDsa.Create(new ECParameters{Curve=ECCurve.NamedCurves.nistP256,
            Q=new ECPoint{X=key[1..33],Y=key[33..]}});
        Assert.True(verify.VerifyData(System.Text.Encoding.ASCII.GetBytes(jwt[0]+"."+jwt[1]),
            WebEncoders.Base64UrlDecode(jwt[2]),HashAlgorithmName.SHA256));
    }

    [Fact]
    public async Task RevokedWhileQueuedDoesNotReceiveReminder()
    {
        await using var factory = new CustomWebApplicationFactory();
        using var client = factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new("Bearer", await TestAuthHelper.RegisterAndLoginAsync(client));
        var today = DateOnly.FromDateTime(DateTime.UtcNow).AddDays(10);
        (await client.PostAsJsonAsync("/api/future-payments",new {categoryId=1,paymentMethodId=1,
            amount=21.25m,importanceLevel="medium",plannedDate=today})).EnsureSuccessStatusCode();
        foreach(var url in new[]{Endpoint,Endpoint+"B"})
            (await client.PostAsJsonAsync("/api/push/enable",new {endpoint=url})).EnsureSuccessStatusCode();
        var devices = factory.Services.GetRequiredService<PushDevices>();
        var uid = devices.Snapshot()[Endpoint].UserId;
        var fake = new FakePush { OnSend = _ => devices.RemoveUser(uid) };
        var scheduler = new PushScheduler(devices,fake,factory.Services.GetRequiredService<IConfiguration>(),
            NullLogger<PushScheduler>.Instance);
        await scheduler.TickAsync(new DateTimeOffset(today.ToDateTime(new TimeOnly(6,0)),TimeSpan.Zero),default);
        Assert.Single(fake.Sent);
        Assert.Empty(devices.Snapshot());
    }

    [Fact]
    public async Task RemindersRespectLocalTimeOwnerDueDateAndDailyLimit()
    {
        await using var factory=new CustomWebApplicationFactory();
        var fake=new FakePush();
        using var app=factory.WithWebHostBuilder(b=>b.ConfigureServices(s=>s.AddSingleton<IPushDelivery>(fake)));
        using var client=app.CreateClient();
        client.DefaultRequestHeaders.Authorization=new("Bearer",await TestAuthHelper.RegisterAndLoginAsync(client));
        var target=new {endpoint=Endpoint};
        (await client.PostAsJsonAsync("/api/push/enable",target)).EnsureSuccessStatusCode();
        var today=DateOnly.FromDateTime(DateTime.UtcNow).AddDays(3);
        var morning=new DateTimeOffset(today.ToDateTime(new TimeOnly(6,0)),TimeSpan.Zero);
        foreach(var offset in new[]{1,3,7})
            (await client.PostAsJsonAsync("/api/future-payments",new {categoryId=1,paymentMethodId=1,
                amount=21.25m,importanceLevel="medium",plannedDate=today.AddDays(offset)})).EnsureSuccessStatusCode();
        using var other=app.CreateClient();
        other.DefaultRequestHeaders.Authorization=new("Bearer",await TestAuthHelper.RegisterAndLoginAsync(other));
        (await other.PostAsJsonAsync("/api/push/enable",new {endpoint=Endpoint+"B"})).EnsureSuccessStatusCode();
        (await other.PostAsJsonAsync("/api/push/disable",target)).EnsureSuccessStatusCode();
        var registered=app.Services.GetRequiredService<PushDevices>().Snapshot();
        Assert.Equal(2,registered.Count);
        var plans=await client.GetFromJsonAsync<System.Text.Json.JsonElement[]>("/api/future-payments");
        Assert.Equal(3,plans!.Length);
        Assert.Equal(registered[Endpoint].UserId,plans[0].GetProperty("userId").GetInt32());
        Assert.Equal(today.AddDays(1).ToString("yyyy-MM-dd"),plans[0].GetProperty("plannedDate").GetString());
        var scheduler=new PushScheduler(app.Services.GetRequiredService<PushDevices>(),fake,
            app.Services.GetRequiredService<IConfiguration>(),NullLogger<PushScheduler>.Instance);
        await scheduler.TickAsync(morning.AddMinutes(-1),default);
        Assert.Empty(fake.Sent);
        const string prefs="/api/push/preferences";
        var options=new {endpoint=Endpoint,hour=10,upcoming=false};
        Assert.Equal(HttpStatusCode.NotFound,(await other.PostAsJsonAsync(prefs,options)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest,(await client.PostAsJsonAsync(prefs,options with {hour=22})).StatusCode);
        (await client.PostAsJsonAsync(prefs,options)).EnsureSuccessStatusCode();
        await scheduler.TickAsync(morning,default);
        await scheduler.TickAsync(morning.AddHours(1),default);
        Assert.Empty(fake.Sent);
        (await client.PostAsJsonAsync(prefs,options with {hour=11,upcoming=true})).EnsureSuccessStatusCode();
        await scheduler.TickAsync(morning.AddMinutes(90),default);
        Assert.Empty(fake.Sent);
        await scheduler.TickAsync(morning.AddHours(2),default);
        await scheduler.TickAsync(morning.AddHours(3),default);
        Assert.Equal(Endpoint,Assert.Single(fake.Sent));
        fake.Response=HttpStatusCode.Gone;
        await scheduler.TickAsync(morning.AddDays(1).AddHours(2),default);
        Assert.Equal(2,fake.Sent.Count);
        Assert.False(app.Services.GetRequiredService<PushDevices>().Snapshot().ContainsKey(Endpoint));
    }
}
