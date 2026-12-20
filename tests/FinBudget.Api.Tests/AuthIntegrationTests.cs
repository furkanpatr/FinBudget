using System.Net;
using FinBudget.Api.Helpers;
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
    [Theory]
    [InlineData(11, false)]
    [InlineData(12, true)]
    [InlineData(256, true)]
    [InlineData(257, false)]
    public async Task RegistrationAndResetHaveSameBounds(int length, bool valid)
    {
        await using var factory = new CustomWebApplicationFactory();
        using var client = factory.CreateClient();
        var email = Guid.NewGuid()+"@example.invalid";
        var password = new string('a',length);
        var registration = await client.PostAsJsonAsync("/api/auth/register",new {name="Test",surname="User",email,password});
        Assert.Equal(valid ? HttpStatusCode.Created : HttpStatusCode.BadRequest,registration.StatusCode);
        var reset=await client.PostAsJsonAsync("/api/auth/reset-password",new {email,password,code="invalid"});
        Assert.Equal(HttpStatusCode.BadRequest,reset.StatusCode);
        var error=await reset.Content.ReadFromJsonAsync<System.Text.Json.JsonElement>();
        Assert.Equal(!valid,error.GetProperty("message").GetString()==FinBudget.Api.Helpers.PasswordPolicy.Message);
    }

    [Fact]
    public async Task ExistingShortPasswordStillWorks()
    {
        await using var factory = new CustomWebApplicationFactory();
        using var client = factory.CreateClient();
        var email=Guid.NewGuid()+"@example.invalid";
        const string password="legacy";
        await using var db=await PaymentTestDatabase.OpenAsync(factory);
        await using var cmd=db.CreateCommand();
        var cipher=factory.Services.GetRequiredService<ProfileCipher>();
        cmd.CommandText="INSERT INTO users(name,surname,email,password_hash,profile_data,email_lookup) VALUES ('','',@email,@hash,@data,@lookup)";
        cmd.Parameters.AddWithValue("email",cipher.Exact(email));
        cmd.Parameters.AddWithValue("data",cipher.Seal(new("Test","Legacy",null,email)));
        cmd.Parameters.AddWithValue("lookup",cipher.Lookup(email));
        cmd.Parameters.AddWithValue("hash",new Microsoft.AspNetCore.Identity.PasswordHasher<object>().HashPassword(new object(),password));
        await cmd.ExecuteNonQueryAsync();
        (await client.PostAsJsonAsync("/api/auth/login",new {email,password})).EnsureSuccessStatusCode();
    }

    [Fact]
    public async Task Registration_TrimsFields_AllowsMissingPhone_AndPreservesPassword()
    {
        await using var factory = new CustomWebApplicationFactory();
        using var client = factory.CreateClient();
        var email = $"identity-{Guid.NewGuid():N}@example.com";
        var password = $" {TestAuthHelper.TestPassword} ";
        var request = new { name = " Test ", surname = " User ", email = $" {email.ToUpperInvariant()} ", password };
        var created = await client.PostAsJsonAsync("/api/auth/register", request);
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        await using var db = await PaymentTestDatabase.OpenAsync(factory);
        await using var check = db.CreateCommand();
        var cipher=factory.Services.GetRequiredService<ProfileCipher>();
        check.CommandText = "SELECT profile_data FROM users WHERE name='' AND surname='' AND phone IS NULL AND email=@email";
        check.Parameters.AddWithValue("email",cipher.Exact(email));
        var encrypted=Assert.IsType<byte[]>(await check.ExecuteScalarAsync());
        Assert.Equal(new AccountProfile("Test","User",null,email),cipher.Open(cipher.Exact(email),encrypted));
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
            INSERT INTO users (name,surname,email,password_hash,profile_data,email_lookup)
            SELECT name,surname,@legacy,password_hash,@data,email_lookup FROM users WHERE email=@email RETURNING id
            """;
        var legacy = email.ToUpperInvariant();
        var cipher=factory.Services.GetRequiredService<ProfileCipher>();
        insert.Parameters.AddWithValue("legacy",cipher.Exact(legacy));
        insert.Parameters.AddWithValue("email",cipher.Exact(email));
        insert.Parameters.AddWithValue("data",cipher.Seal(new("Test","User",null,legacy)));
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
            new {name="Test",surname="User",email,password=TestAuthHelper.TestPassword});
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
            password = TestAuthHelper.TestPassword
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
        var password = TestAuthHelper.TestPassword;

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
            password = TestAuthHelper.TestPassword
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
            password = TestAuthHelper.TestPassword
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
