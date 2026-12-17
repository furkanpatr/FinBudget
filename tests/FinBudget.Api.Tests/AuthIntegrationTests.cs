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
    public async Task Registration_TrimsFields_AllowsMissingPhone_AndPreservesPassword()
    {
        await using var factory = new CustomWebApplicationFactory();
        using var client = factory.CreateClient();
        var email = $"identity-{Guid.NewGuid():N}@example.com";
        var password = " 123456 ";
        var request = new { name = " Test ", surname = " User ", email = $" {email.ToUpperInvariant()} ", password };
        var created = await client.PostAsJsonAsync("/api/auth/register", request);
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        await using var db = await PaymentTestDatabase.OpenAsync(factory);
        await using var check = db.CreateCommand();
        check.CommandText = "SELECT name='Test' AND surname='User' AND phone IS NULL FROM users WHERE email=@email";
        check.Parameters.AddWithValue("email",email);
        Assert.Equal(true, await check.ExecuteScalarAsync());
        var duplicate = await client.PostAsJsonAsync("/api/auth/register", request with { email = email });
        Assert.Equal(HttpStatusCode.BadRequest,duplicate.StatusCode);
        var login = await client.PostAsJsonAsync("/api/auth/login", new { request.email, password });
        Assert.Equal(HttpStatusCode.OK,login.StatusCode);
        var wrong = await client.PostAsJsonAsync("/api/auth/login",new { email, password=password.Trim() });
        Assert.Equal(HttpStatusCode.Unauthorized,wrong.StatusCode);
    }

    [Fact]
    public async Task Login_AmbiguousLegacyAccounts_RequiresExactAddress()
    {
        await using var factory = new CustomWebApplicationFactory();
        using var client = factory.CreateClient();
        var email = $"legacy-{Guid.NewGuid():N}@example.com";
        var password = Guid.NewGuid().ToString();
        (await client.PostAsJsonAsync("/api/auth/register", new {name="Test",surname="User",email,password})).EnsureSuccessStatusCode();
        await using var db = await PaymentTestDatabase.OpenAsync(factory);
        await using var insert = db.CreateCommand();
        insert.CommandText = """
            INSERT INTO users (name,surname,email,password_hash)
            SELECT name,surname,@legacy,password_hash FROM users WHERE email=@email RETURNING id
            """;
        var legacy = email.ToUpperInvariant();
        insert.Parameters.AddWithValue("legacy",legacy);
        insert.Parameters.AddWithValue("email",email);
        Assert.NotNull(await insert.ExecuteScalarAsync());
        async Task<HttpResponseMessage> Login(string address) =>
            await client.PostAsJsonAsync("/api/auth/login",new {email=address,password});
        Assert.Equal(HttpStatusCode.Unauthorized,(await Login("L"+email[1..])).StatusCode);
        foreach (var address in new[] { email, legacy })
        {
            var response = await Login(address);
            response.EnsureSuccessStatusCode();
            var body = await response.Content.ReadFromJsonAsync<System.Text.Json.JsonElement>();
            Assert.Equal(address,body.GetProperty("email").GetString());
        }
    }

    [Theory]
    [InlineData("not-an-address")]
    [InlineData("Test <user@example.com>")]
    [InlineData("foo@@example.com")]
    [InlineData("a@bad..example")]
    [InlineData("a b@example.com")]
    public async Task Registration_RejectsInvalidAddress(string email)
    {
        await using var factory = new CustomWebApplicationFactory();
        using var client = factory.CreateClient();
        var response = await client.PostAsJsonAsync("/api/auth/register",
            new {name="Test",surname="User",email,password="123456"});
        Assert.Equal(HttpStatusCode.BadRequest,response.StatusCode);
    }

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
