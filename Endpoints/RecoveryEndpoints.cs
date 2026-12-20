using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using FinBudget.Api.Helpers;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Identity;
using Npgsql;

namespace FinBudget.Api.Endpoints;

public static class RecoveryEndpoints
{
    public record IssueRequest(string Password);
    public record ResetRequest(string Email, string Code, string Password);

    internal static string Stamp(string hash, IConfiguration config) =>
        Convert.ToHexString(HMACSHA256.HashData(Encoding.UTF8.GetBytes(config["Jwt:Key"]!),
            Encoding.UTF8.GetBytes("FinBudget/credential/v1/" + hash)));

    public static async Task ValidateCredential(TokenValidatedContext context)
    {
        var principal = context.Principal;
        if (principal is null || !UserIdHelper.TryGetUserId(principal, out var uid))
        {
            context.Fail("Invalid session");
            return;
        }
        var config = context.HttpContext.RequestServices.GetRequiredService<IConfiguration>();
        var ct = context.HttpContext.RequestAborted;
        await using var db = new NpgsqlConnection(config.GetConnectionString("DefaultConnection"));
        await db.OpenAsync(ct);
        var device = principal.FindFirstValue("device");
        await using var cmd = new NpgsqlCommand(device == null
            ? "SELECT password_hash FROM users WHERE id=@id"
            : """
              SELECT password_hash FROM users WHERE id=@id AND EXISTS (
                SELECT 1 FROM public.device_sessions
                WHERE session_id=@device AND user_id=@id AND expires_at>now())
              """,db);
        if (device != null) cmd.Parameters.AddWithValue("device", Guid.Parse(device));
        cmd.Parameters.AddWithValue("id",uid);
        if (await cmd.ExecuteScalarAsync(ct) is not string hash ||
            principal.FindFirstValue("credential") != Stamp(hash,config))
            context.Fail("Session expired");
    }

    public static void MapRecoveryEndpoints(this WebApplication app)
    {
        app.MapPost("/api/auth/recovery-code", async (IssueRequest request, ClaimsPrincipal user,
            IConfiguration config, HttpResponse response, CancellationToken ct) =>
        {
            response.Headers.CacheControl = "no-store";
            if (!UserIdHelper.TryGetUserId(user,out var uid)) return Results.Unauthorized();
            if (string.IsNullOrEmpty(request.Password)) return Results.BadRequest();
            await using var db = new NpgsqlConnection(config.GetConnectionString("DefaultConnection"));
            await db.OpenAsync(ct);
            await using var read = new NpgsqlCommand("SELECT password_hash FROM users WHERE id=@id",db);
            read.Parameters.AddWithValue("id",uid);
            if (await read.ExecuteScalarAsync(ct) is not string hash ||
                new PasswordHasher<object>().VerifyHashedPassword(new object(),hash,request.Password)==PasswordVerificationResult.Failed)
                return Results.BadRequest(new { message="Mevcut şifreni kontrol et." });
            var secret = RandomNumberGenerator.GetBytes(16);
            await using var save = new NpgsqlCommand(
                "UPDATE users SET recovery_hash=@digest WHERE id=@id AND password_hash=@hash",db);
            save.Parameters.AddWithValue("digest",SHA256.HashData(secret));
            save.Parameters.AddWithValue("id",uid);
            save.Parameters.AddWithValue("hash",hash);
            if (await save.ExecuteNonQueryAsync(ct)!=1) return Results.Conflict();
            return Results.Ok(new { code=Convert.ToHexString(secret) });
        }).RequireAuthorization().RequireRateLimiting("recovery");

        app.MapPost("/api/auth/reset-password", async (ResetRequest request,
            IConfiguration config, CancellationToken ct) =>
        {
            if (!PasswordPolicy.Accepts(request.Password))
                return Results.BadRequest(new { message=PasswordPolicy.Message });
            var invalid = Results.BadRequest(new { message="E-posta veya kurtarma kodu geçersiz." });
            if (string.IsNullOrWhiteSpace(request.Email) || request.Email.Contains('\0') ||
                request.Code is not { Length:32 } || !request.Code.All(char.IsAsciiHexDigit)) return invalid;
            var passwordHash = new PasswordHasher<object>().HashPassword(new object(),request.Password);
            await using var db = new NpgsqlConnection(config.GetConnectionString("DefaultConnection"));
            await db.OpenAsync(ct);
            await using var cmd = new NpgsqlCommand(
                "UPDATE users SET password_hash=@hash, recovery_hash=NULL WHERE recovery_hash=@digest " +
                "AND email_lookup=@email",db);
            cmd.Parameters.AddWithValue("digest",SHA256.HashData(Convert.FromHexString(request.Code)));
            cmd.Parameters.AddWithValue("email",app.Services.GetRequiredService<ProfileCipher>().Lookup(request.Email));
            cmd.Parameters.AddWithValue("hash",passwordHash);
            return await cmd.ExecuteNonQueryAsync(ct)==1 ? Results.NoContent() : invalid;
        }).RequireRateLimiting("recovery");
    }
}
