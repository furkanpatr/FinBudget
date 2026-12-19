using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc.Testing;

namespace FinBudget.Api.Tests;

public class DeviceSessionTests
{
    private static HttpClient Browser(CustomWebApplicationFactory factory) =>
        factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri("https://localhost") });

    private static async Task<HttpResponseMessage> Send(HttpClient browser, string path, string action, object? body=null)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/auth/"+path);
        request.Headers.Add("X-FinBudget-Session", action);
        if (body != null) request.Content = JsonContent.Create(body);
        return await browser.SendAsync(request);
    }

    [Theory]
    [InlineData("logout")]
    [InlineData("forget")]
    [InlineData("reset")]
    [InlineData("delete")]
    public async Task RememberedDeviceCanRestoreUntilRevoked(string operation)
    {
        await using var factory = new CustomWebApplicationFactory();
        using var browser = Browser(factory);
        var email = Guid.NewGuid()+"@example.invalid";
        var password = Guid.NewGuid().ToString();
        var login = new { email,password };
        (await browser.PostAsJsonAsync("/api/auth/register",new {name="Test",surname="Device",email,password})).EnsureSuccessStatusCode();
        var normal = await browser.PostAsJsonAsync("/api/auth/login",login);
        normal.EnsureSuccessStatusCode();
        Assert.False(normal.Headers.Contains("Set-Cookie"));
        var response = await Send(browser,"login","remember",login);
        response.EnsureSuccessStatusCode();
        var cookie = response.Headers.GetValues("Set-Cookie").Single(s=>s.StartsWith("__Host-finbudget="));
        foreach (var part in new[]{"secure","httponly","samesite=strict","max-age=2592000","path=/"})
            Assert.Contains(part,cookie,StringComparison.OrdinalIgnoreCase);
        Assert.Equal(HttpStatusCode.Unauthorized,(await browser.PostAsync("/api/auth/session",null)).StatusCode);
        // A new browser process has the cookie, no previous bearer token.
        using var reopened = Browser(factory);
        reopened.DefaultRequestHeaders.Add("Cookie",cookie.Split(';')[0]);
        var restored = await Send(reopened,"session","restore");
        restored.EnsureSuccessStatusCode();
        Assert.True(restored.Headers.CacheControl?.NoStore);
        var json = await restored.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(email,json.GetProperty("email").GetString());
        using var api=Browser(factory);
        api.DefaultRequestHeaders.Authorization=new("Bearer",json.GetProperty("token").GetString());
        (await api.GetAsync("/api/incomes")).EnsureSuccessStatusCode();
        switch(operation)
        {
            case "logout":
                Assert.Equal(HttpStatusCode.BadRequest,(await browser.PostAsync("/api/auth/logout",null)).StatusCode);
                (await Send(browser,"logout","logout")).EnsureSuccessStatusCode();
                break;
            case "forget":
                (await Send(browser,"login","forget",login)).EnsureSuccessStatusCode();
                break;
            case "reset":
                var issue=await api.PostAsJsonAsync("/api/auth/recovery-code",new {password});
                var code=(await issue.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString();
                (await browser.PostAsJsonAsync("/api/auth/reset-password",new {email,code,password=Guid.NewGuid().ToString()})).EnsureSuccessStatusCode();
                break;
            case "delete":
                (await api.PostAsJsonAsync("/api/account/delete",new {password,confirmationText="SİL"})).EnsureSuccessStatusCode();
                break;
        }
        Assert.Equal(HttpStatusCode.Unauthorized,(await Send(reopened,"session","restore")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized,(await api.GetAsync("/api/incomes")).StatusCode);
    }
}
