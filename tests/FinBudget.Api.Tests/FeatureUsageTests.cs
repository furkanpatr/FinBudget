using System.Net;
using System.Net.Http.Json;
using FinBudget.Api.Services;
using Microsoft.Extensions.DependencyInjection;

namespace FinBudget.Api.Tests;

public class FeatureUsageTests
{
    [Fact]
    public async Task CountOnlySuccessfulActionsWithoutReplaysOrOptOuts()
    {
        await using var app = new CustomWebApplicationFactory();
        using var client = app.CreateClient();
        var usage = app.Services.GetRequiredService<FeatureUsage>();
        const string path = "/api/incomes";
        var payload = new { incomeCategoryId=1, amount=123.45m, date="2025-02-02", description="synthetic" };
        Assert.Equal(HttpStatusCode.Unauthorized,(await client.PostAsJsonAsync(path,payload)).StatusCode);
        var token = await TestAuthHelper.RegisterAndLoginAsync(client);
        client.DefaultRequestHeaders.Authorization = new("Bearer",token);
        (await client.GetAsync(path+"?limit=2")).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.BadRequest,(await client.PostAsJsonAsync(path,new {amount=0})).StatusCode);
        Assert.Empty(usage.Snapshot());
        client.DefaultRequestHeaders.Add("Idempotency-Key",Guid.NewGuid().ToString());
        foreach (var response in await Task.WhenAll(client.PostAsJsonAsync(path,payload),client.PostAsJsonAsync(path,payload)))
            Assert.Equal(HttpStatusCode.Created,response.StatusCode);
        client.DefaultRequestHeaders.Remove("Idempotency-Key");
        foreach (var (header, value) in new[]{("DNT","1"),("Sec-GPC","1"),("X-FinBudget-Usage","off")})
        {
            client.DefaultRequestHeaders.Add(header,value);
            (await client.PostAsJsonAsync(path,payload)).EnsureSuccessStatusCode();
            client.DefaultRequestHeaders.Remove(header);
        }
        var counter = Assert.Single(usage.Snapshot());
        Assert.Equal("income_add",counter.Key.Feature);
        Assert.Equal(1,counter.Value);
        (await client.PostAsJsonAsync("/api/accounts",new {name="Synthetic"})).EnsureSuccessStatusCode();
        (await client.PostAsJsonAsync("/api/cards",new {name="Synthetic"})).EnsureSuccessStatusCode();
        Assert.Equal(new[]{"account_add","card_add","income_add"}, usage.Snapshot().Keys.Select(x=>x.Feature).Order());
    }

    [Fact]
    public async Task ViewSignalsAcceptOnlyFixedKeysAndNoPayload()
    {
        await using var app = new CustomWebApplicationFactory();
        using var browser = app.CreateClient();
        var usage = app.Services.GetRequiredService<FeatureUsage>();
        const string path="/api/usage/view";
        browser.DefaultRequestHeaders.Add("X-FinBudget-View","unknown");
        Assert.Equal(HttpStatusCode.BadRequest,(await browser.PostAsync(path,null)).StatusCode);
        browser.DefaultRequestHeaders.Remove("X-FinBudget-View");
        browser.DefaultRequestHeaders.Add("X-FinBudget-View","discipline");
        Assert.Equal(HttpStatusCode.BadRequest,(await browser.PostAsJsonAsync(path,new {amount=1})).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest,(await browser.PostAsync(path+"?extra=1",null)).StatusCode);
        browser.DefaultRequestHeaders.Add("Sec-Fetch-Site","cross-site");
        Assert.Equal(HttpStatusCode.BadRequest,(await browser.PostAsync(path,null)).StatusCode);
        browser.DefaultRequestHeaders.Remove("Sec-Fetch-Site");
        Assert.Empty(usage.Snapshot());
        var requests=Enumerable.Range(0,20).Select(_=>browser.PostAsync(path,null));
        Assert.All(await Task.WhenAll(requests), r=>Assert.Equal(HttpStatusCode.NoContent,r.StatusCode));
        var total=Assert.Single(usage.Snapshot());
        Assert.Equal("view_discipline",total.Key.Feature);
        Assert.Equal(20,total.Value);
        await usage.FlushAsync(default);
        Assert.Empty(usage.Snapshot());
        Assert.Equal(HttpStatusCode.NotFound,(await browser.GetAsync("/api/usage/report")).StatusCode);
    }
}
