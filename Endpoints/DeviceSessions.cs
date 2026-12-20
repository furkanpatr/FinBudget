using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.IdentityModel.Tokens;
using Npgsql;

namespace FinBudget.Api.Endpoints;

internal static class DeviceSessions
{
    private const string Cookie = "__Host-finbudget";
    private const string Header = "X-FinBudget-Session";
    private static CookieOptions Options() => new()
    {
        Secure = true, HttpOnly = true, SameSite = SameSiteMode.Strict, Path = "/",
        IsEssential = true
    };

    private static bool Allowed(HttpRequest request, string action) =>
        request.IsHttps && request.Headers[Header].ToString() == action &&
        request.Headers["Sec-Fetch-Site"].ToString() is "" or "same-origin";

    private static byte[]? Digest(HttpRequest request) =>
        request.Cookies[Cookie] is { Length: 64 } value
            ? SHA256.HashData(Encoding.UTF8.GetBytes(value)) : null;

    private static IResult Issue(IConfiguration config, int id, string email, string stamp, Guid? device)
    {
        var claims = new List<Claim> {
            new("credential", stamp), new(ClaimTypes.NameIdentifier, id.ToString())
        };
        if (device.HasValue) claims.Add(new Claim("device", device.Value.ToString()));
        var key = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(config["Jwt:Key"]!));
        var jwt = new JwtSecurityToken(config["Jwt:Issuer"], config["Jwt:Audience"], claims,
            expires: DateTime.UtcNow.AddHours(1),
            signingCredentials: new SigningCredentials(key, SecurityAlgorithms.HmacSha256));
        return Results.Ok(new { id, email, token = new JwtSecurityTokenHandler().WriteToken(jwt),
            remembered = device.HasValue, message = "Giriş başarılı" });
    }

    private static async Task Revoke(NpgsqlConnection db, byte[] digest, CancellationToken ct)
    {
        await using var cmd = new NpgsqlCommand("DELETE FROM public.device_sessions WHERE token_hash=@hash", db);
        cmd.Parameters.AddWithValue("hash", digest);
        await cmd.ExecuteNonQueryAsync(ct);
    }

    internal static async Task<IResult> Login(HttpContext context, NpgsqlConnection db, IConfiguration config,
        int id, string email, string passwordHash)
    {
        context.Response.Headers.CacheControl = "no-store";
        var stamp = RecoveryEndpoints.Stamp(passwordHash, config);
        var remember = Allowed(context.Request, "remember");
        if (!remember && !Allowed(context.Request, "forget")) return Issue(config,id,email,stamp,null);
        var ct = context.RequestAborted;
        await using var tx = await db.BeginTransactionAsync(ct);
        if (Digest(context.Request) is { } previous) await Revoke(db, previous, ct);
        if (!remember)
        {
            await tx.CommitAsync(ct);
            context.Response.Cookies.Delete(Cookie, Options());
            return Issue(config,id,email,stamp,null);
        }
        var secret = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
        var device = Guid.NewGuid();
        await using var insert = new NpgsqlCommand("""
            DELETE FROM public.device_sessions WHERE expires_at <= now() OR (user_id=@id AND credential<>@stamp);
            INSERT INTO public.device_sessions(token_hash, session_id, user_id, credential, expires_at)
            VALUES (@hash,@device,@id,@stamp,now()+interval '720 hours')
            """, db, tx);
        insert.Parameters.AddWithValue("hash", SHA256.HashData(Encoding.UTF8.GetBytes(secret)));
        insert.Parameters.AddWithValue("device", device);
        insert.Parameters.AddWithValue("id", id);
        insert.Parameters.AddWithValue("stamp", stamp);
        await insert.ExecuteNonQueryAsync(ct);
        await tx.CommitAsync(ct);
        var options = Options();
        options.MaxAge = TimeSpan.FromDays(30);
        context.Response.Cookies.Append(Cookie, secret, options);
        return Issue(config,id,email,stamp,device);
    }

    internal static void MapDeviceSessions(this WebApplication app)
    {
        app.MapPost("/api/auth/session", async (HttpContext context, IConfiguration config, CancellationToken ct) =>
        {
            context.Response.Headers.CacheControl = "no-store";
            if (!Allowed(context.Request,"restore") || Digest(context.Request) is not { } hash)
                return Results.Unauthorized();
            await using var db = new NpgsqlConnection(config.GetConnectionString("DefaultConnection"));
            await db.OpenAsync(ct);
            await using var cmd = new NpgsqlCommand("""
                SELECT u.id,u.email,u.password_hash,s.session_id,s.credential,u.profile_data
                FROM public.device_sessions s JOIN public.users u ON s.user_id=u.id
                WHERE s.token_hash=@hash AND s.expires_at>now()
                """, db);
            cmd.Parameters.AddWithValue("hash", hash);
            await using var reader = await cmd.ExecuteReaderAsync(ct);
            if (!await reader.ReadAsync(ct) || reader.GetString(4) != RecoveryEndpoints.Stamp(reader.GetString(2),config))
                return Results.Unauthorized();
            var profile = context.RequestServices.GetRequiredService<FinBudget.Api.Helpers.ProfileCipher>()
                .Open(reader.GetString(1),reader.GetFieldValue<byte[]>(5));
            return Issue(config,reader.GetInt32(0),profile.Email,reader.GetString(4),reader.GetGuid(3));
        });

        app.MapPost("/api/auth/logout", async (HttpContext context, IConfiguration config, CancellationToken ct) =>
        {
            context.Response.Headers.CacheControl = "no-store";
            if (!Allowed(context.Request,"logout")) return Results.BadRequest();
            if (Digest(context.Request) is { } hash)
            {
                await using var db = new NpgsqlConnection(config.GetConnectionString("DefaultConnection"));
                await db.OpenAsync(ct);
                await Revoke(db, hash, ct);
            }
            context.Response.Cookies.Delete(Cookie, Options());
            return Results.NoContent();
        });
    }
}
