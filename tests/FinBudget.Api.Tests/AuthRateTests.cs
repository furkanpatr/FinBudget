using System.Net;
using System.Net.Http.Json;

namespace FinBudget.Api.Tests;

public class AuthRateTests
{
    [Theory]
    [InlineData("register",6)]
    [InlineData("login",12)]
    public async Task LimitsAreIndependentAndCannotBeSpoofed(string path,int limit)
    {
        await using var factory = new CustomWebApplicationFactory();
        var client = factory.CreateClient();
        for(var i=0;i<=limit;i++)
        {
            client.DefaultRequestHeaders.Remove("X-Real-IP");
            client.DefaultRequestHeaders.Add("X-Real-IP",$"192.0.2.{i+1}");
            var response = await client.PostAsJsonAsync("/api/auth/"+path,new {});
            Assert.Equal(i==limit ? HttpStatusCode.TooManyRequests : HttpStatusCode.BadRequest,response.StatusCode);
        }
        var other = path=="login" ? "register" : "login";
        Assert.Equal(HttpStatusCode.BadRequest,(await client.PostAsJsonAsync("/api/auth/"+other,new {})).StatusCode);
    }

    [Fact]
    public async Task RecoveryIsSingleUseAndRevokesExistingTokens()
    {
        await using var factory = new CustomWebApplicationFactory();
        var client = factory.CreateClient();
        var email = Guid.NewGuid()+"@example.invalid";
        var password = Guid.NewGuid().ToString();
        var next = Guid.NewGuid().ToString();
        (await client.PostAsJsonAsync("/api/auth/register",new { email,password,name="Test",surname="Recovery" })).EnsureSuccessStatusCode();
        var login = await client.PostAsJsonAsync("/api/auth/login",new {email,password});
        var json = await login.Content.ReadFromJsonAsync<System.Text.Json.JsonElement>();
        client.DefaultRequestHeaders.Authorization = new("Bearer",json.GetProperty("token").GetString());
        const string issue="/api/auth/recovery-code";
        Assert.Equal(HttpStatusCode.BadRequest,(await client.PostAsJsonAsync(issue,new {password=next})).StatusCode);
        var issued=await client.PostAsJsonAsync(issue,new {password});
        Assert.True(issued.Headers.CacheControl?.NoStore);
        var code=(await issued.Content.ReadFromJsonAsync<System.Text.Json.JsonElement>()).GetProperty("code").GetString();
        var anonymous=factory.CreateClient();
        Task<HttpResponseMessage> Reset(string address)=>anonymous.PostAsJsonAsync("/api/auth/reset-password",new {email=address,password=next,code});
        Assert.Equal(HttpStatusCode.BadRequest,(await Reset("other@example.invalid")).StatusCode);
        var attempts=await Task.WhenAll(Reset(email),Reset(email));
        Assert.Single(attempts,r=>r.StatusCode==HttpStatusCode.NoContent);
        Assert.Single(attempts,r=>r.StatusCode==HttpStatusCode.BadRequest);
        Assert.Equal(HttpStatusCode.Unauthorized,(await client.GetAsync("/api/future-payments")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized,(await anonymous.PostAsJsonAsync("/api/auth/login",new {email,password})).StatusCode);
        (await anonymous.PostAsJsonAsync("/api/auth/login",new {email,password=next})).EnsureSuccessStatusCode();
    }
}
