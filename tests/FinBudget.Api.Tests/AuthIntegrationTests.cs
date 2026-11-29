using System.Net;
using System.Net.Http.Json;
using System.IdentityModel.Tokens.Jwt;
using System.Net.Http.Headers;
using System.Text;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.Tokens;

namespace FinBudget.Api.Tests;

public class AuthIntegrationTests
{
    [Fact]
    public async Task Register_WithValidData_ReturnsCreated()


    {
        await using var factory =
            new CustomWebApplicationFactory();

        var client = factory.CreateClient();

        var request = new
        {
            name = "Test",
            surname = "User",
            phone = "5551112233",
            email = $"test-{Guid.NewGuid()}@example.com",
            password = "123456"
        };

        var response = await client.PostAsJsonAsync(
            "/api/auth/register",
            request
        );

        Assert.Equal(
            HttpStatusCode.Created,
            response.StatusCode
        );

    }

    [Fact]
    public async Task Login_WithValidCredentials_ReturnsOk()
    {
        await using var factory =
            new CustomWebApplicationFactory();

        var client = factory.CreateClient();

        var email = $"login-{Guid.NewGuid()}@example.com";
        var password = "123456";

        var registerRequest = new
        {
            name = "Login",
            surname = "Test",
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
    }

    [Fact]
    public async Task Login_WithWrongPassword_ReturnsUnauthorized()
    {
        await using var factory =
            new CustomWebApplicationFactory();

        var client = factory.CreateClient();

        var email = $"wrong-password-{Guid.NewGuid()}@example.com";

        var registerRequest = new
        {
            name = "Wrong",
            surname = "Password",
            phone = "5551112233",
            email,
            password = "123456"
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
            password = "wrongpassword"
        };

        var loginResponse = await client.PostAsJsonAsync(
            "/api/auth/login",
            loginRequest
        );

        Assert.Equal(
            HttpStatusCode.Unauthorized,
            loginResponse.StatusCode
        );
    }

    [Fact]
    public async Task Register_WithDuplicateEmail_ReturnsBadRequest()
    {
        await using var factory =
            new CustomWebApplicationFactory();

        var client = factory.CreateClient();

        var email = $"duplicate-{Guid.NewGuid()}@example.com";

        var request = new
        {
            name = "Duplicate",
            surname = "User",
            phone = "5551112233",
            email,
            password = "123456"
        };

        var firstResponse = await client.PostAsJsonAsync(
            "/api/auth/register",
            request
        );

        Assert.Equal(
            HttpStatusCode.Created,
            firstResponse.StatusCode
        );

        var secondResponse = await client.PostAsJsonAsync(
            "/api/auth/register",
            request
        );

        Assert.Equal(
            HttpStatusCode.BadRequest,
            secondResponse.StatusCode
        );
    }

    [Theory]
    [InlineData("Invalid.Issuer", "FinBudget.Client")]
    [InlineData("FinBudget.Api", "Invalid.Audience")]
    public async Task Jwt_WithInvalidIssuerOrAudience_ReturnsUnauthorized(
        string issuer,
        string audience)
    {
        await using var factory =
            new CustomWebApplicationFactory();

        var client = factory.CreateClient();

        var configuration =
            factory.Services.GetRequiredService<IConfiguration>();

        var key = new SymmetricSecurityKey(
            Encoding.UTF8.GetBytes(configuration["Jwt:Key"]!)
        );

        var token = new JwtSecurityToken(
            issuer: issuer,
            audience: audience,
            expires: DateTime.UtcNow.AddHours(1),
            signingCredentials: new SigningCredentials(
                key,
                SecurityAlgorithms.HmacSha256
            )
        );

        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue(
                "Bearer",
                new JwtSecurityTokenHandler().WriteToken(token)
            );

        var response = await client.GetAsync("/api/expenses");

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }
}
