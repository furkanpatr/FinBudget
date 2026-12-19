using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace FinBudget.Api.Tests;

public static class TestAuthHelper
{
    internal static readonly string TestPassword = Guid.NewGuid().ToString("N");

    public static async Task<string> RegisterAndLoginAsync(HttpClient client)
    {
        var email = $"auth-{Guid.NewGuid()}@example.com";
        var password = TestAuthHelper.TestPassword;

        var registerRequest = new
        {
            name = "Test",
            surname = "User",
            phone = "5551112233",
            email,
            password
        };

        var registerResponse = await client.PostAsJsonAsync(
            "/api/auth/register",
            registerRequest
        );

        Assert.Equal(
            HttpStatusCode.Created,
            registerResponse.StatusCode
        );

        var loginRequest = new
        {
            email,
            password
        };

        var loginResponse = await client.PostAsJsonAsync(
            "/api/auth/login",
            loginRequest
        );

        Assert.Equal(
            HttpStatusCode.OK,
            loginResponse.StatusCode
        );

        var json =
            await loginResponse.Content.ReadFromJsonAsync<JsonElement>();

        return json.GetProperty("token").GetString()!;
    }
}
