using Microsoft.AspNetCore.Identity;
using Npgsql;
using FinBudget.Api.Models;
using FinBudget.Api.Helpers;
using System.Net.Mail;

namespace FinBudget.Api.Endpoints;

public static class AuthEndpoints
{
    public static void MapAuthEndpoints(this WebApplication app)
    {
        var profiles = app.Services.GetRequiredService<ProfileCipher>();
        app.MapPost("/api/auth/register", async (
            RegisterRequest request,
            IConfiguration configuration,
            ILoggerFactory loggerFactory) =>
        {
            if (string.IsNullOrWhiteSpace(request.Name) ||
                string.IsNullOrWhiteSpace(request.Surname) ||
                string.IsNullOrWhiteSpace(request.Email) ||
                string.IsNullOrWhiteSpace(request.Password))
            {
                return Results.BadRequest(new
                {
                    message = "Ad, soyad, e-posta ve şifre alanlarını doldurun."
                });
            }

            if (!PasswordPolicy.Accepts(request.Password))
            {
                return Results.BadRequest(new
                {
                    message = PasswordPolicy.Message
                });
            }

            var address = request.Email.Trim();
            var name = request.Name.Trim();
            var surname = request.Surname.Trim();
            var phone = request.Phone?.Trim();
            if (name.Length > 100 || surname.Length > 100 || phone?.Length > 100 ||
                name.Any(char.IsControl) || surname.Any(char.IsControl) || phone?.Any(char.IsControl) == true)
            {
                return Results.BadRequest(new { message = "Ad, soyad ve telefon en fazla 100 karakter olmalıdır. Kontrol karakteri kullanmayın." });
            }
            if (address.Length > 100 || address.Any(c => char.IsWhiteSpace(c) || char.IsControl(c)) ||
                !MailAddress.TryCreate(address, out var parsed) || parsed.Address != address ||
                parsed.User.StartsWith('.') || parsed.User.EndsWith('.') || address.Contains("..") ||
                parsed.Host.Split('.').Any(part => part.Length == 0 || part.StartsWith('-') || part.EndsWith('-')))
                return Results.BadRequest(new { message = "En fazla 100 karakterli geçerli bir e-posta adresi girin." });

            try
            {
                var connectionString =
                    configuration.GetConnectionString("DefaultConnection");

                await using var connection =
                    new NpgsqlConnection(connectionString);

                await connection.OpenAsync();

                var checkEmailSql = """
                    SELECT EXISTS (
                        SELECT 1 FROM users
                        WHERE email_lookup = @email
                    );
                    """;

                await using var checkEmailCommand =
                    new NpgsqlCommand(checkEmailSql, connection);

                checkEmailCommand.Parameters.AddWithValue(
                    "email",
                    profiles.Lookup(address)
                );

                if (await checkEmailCommand.ExecuteScalarAsync() is true)
                {
                    return Results.BadRequest(new
                    {
                        message = "Bu e-posta adresi zaten kayıtlı. Giriş yapabilirsiniz."
                    });
                }

                var passwordHasher =
                    new PasswordHasher<object>();

                var passwordHash =
                    passwordHasher.HashPassword(
                        null!,
                        request.Password
                    );

                var profile = new AccountProfile(name, surname, string.IsNullOrEmpty(phone) ? null : phone,
                    ProfileCipher.Normalize(address));
                var insertUserSql = """
                    INSERT INTO users
                        (name, surname, email, password_hash, profile_data, email_lookup)
                    VALUES
                        ('', '', @email, @passwordHash, @data, @lookup)
                    RETURNING id;
                    """;

                await using var insertUserCommand =
                    new NpgsqlCommand(insertUserSql, connection);

                insertUserCommand.Parameters.AddWithValue("email", profiles.Exact(profile.Email));
                insertUserCommand.Parameters.AddWithValue("lookup", profiles.Lookup(profile.Email));
                insertUserCommand.Parameters.AddWithValue("data", profiles.Seal(profile));

                insertUserCommand.Parameters.AddWithValue(
                    "passwordHash",
                    passwordHash
                );

                var newUserId =
                    Convert.ToInt32(
                        await insertUserCommand.ExecuteScalarAsync()
                    );

                return Results.Json(
                    new
                    {
                        id = newUserId,
                        message = "Kullanıcı başarıyla oluşturuldu"
                    },
                    statusCode: StatusCodes.Status201Created
                );
            }
            catch (PostgresException ex) when (ex.SqlState == "23505")
            {
                return Results.BadRequest(new
                {
                    message = "Bu e-posta adresi zaten kayıtlı. Giriş yapabilirsiniz."
                });
            }
            catch (Exception ex)
            {
                var logger = loggerFactory.CreateLogger("AuthEndpoints");

                logger.LogError(
                    "User registration failed. ExceptionType: {ExceptionType}",
                    ex.GetType().Name
                );

                return Results.Problem(
                    "Kullanıcı oluşturulurken beklenmeyen bir hata oluştu."
                );
            }
        }).RequireRateLimiting("register");

        app.MapPost("/api/auth/login", async (
            LoginRequest request,
            HttpContext context,
            IConfiguration configuration,
            ILoggerFactory loggerFactory) =>
        {
            if (string.IsNullOrWhiteSpace(request.Email) ||
                string.IsNullOrWhiteSpace(request.Password))
            {
                return Results.BadRequest(new
                {
                    message = "E-posta ve şifre alanlarını doldurun."
                });
            }

            if (request.Email.Contains('\0')) return Results.Unauthorized();

            try
            {
                var connectionString =
                    configuration.GetConnectionString("DefaultConnection");

                await using var connection =
                    new NpgsqlConnection(connectionString);

                await connection.OpenAsync();

                // Eski kayıtlarda yazımı farklı iki adres varsa yalnızca tam eşleşme kabul edilir.
                var sql = """
                    SELECT
                        id,
                        email,
                        password_hash, profile_data
                    FROM users
                    WHERE email_lookup = @trimmed
                    ORDER BY (email = @email) DESC
                    LIMIT 2;
                    """;

                await using var command =
                    new NpgsqlCommand(sql, connection);

                command.Parameters.AddWithValue(
                    "email",
                    profiles.Exact(request.Email)
                );
                command.Parameters.AddWithValue("trimmed", profiles.Lookup(request.Email));

                await using var reader =
                    await command.ExecuteReaderAsync();

                if (!await reader.ReadAsync())
                {
                    return Results.Unauthorized();
                }

                var userId =
                    reader.GetInt32(0);

                var token = reader.GetString(1);
                var encrypted = reader.GetFieldValue<byte[]>(3);

                var passwordHash =
                    reader.GetString(2);

                if (token != profiles.Exact(request.Email) && await reader.ReadAsync())
                    return Results.Unauthorized();

                var passwordHasher =
                    new PasswordHasher<object>();

                var passwordResult =
                    passwordHasher.VerifyHashedPassword(
                        null!,
                        passwordHash,
                        request.Password
                    );

                if (passwordResult == PasswordVerificationResult.Failed)
                {
                    return Results.Unauthorized();
                }

                await reader.CloseAsync();
                var email = profiles.Open(token, encrypted).Email;
                return await DeviceSessions.Login(context, connection, configuration, userId, email, passwordHash);
            }
            catch (Exception ex)
            {
                var logger = loggerFactory.CreateLogger("AuthEndpoints");

                logger.LogError(
                    "User login failed. ExceptionType: {ExceptionType}",
                    ex.GetType().Name
                );

                return Results.Problem(
                    "Giriş işlemi sırasında beklenmeyen bir hata oluştu."
                );
            }
        }).RequireRateLimiting("login");
    }
}
