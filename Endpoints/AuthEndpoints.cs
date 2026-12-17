using Microsoft.AspNetCore.Identity;
using Microsoft.IdentityModel.Tokens;
using Npgsql;
using FinBudget.Api.Models;
using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Text;
using System.Net.Mail;

namespace FinBudget.Api.Endpoints;

public static class AuthEndpoints
{
    public static void MapAuthEndpoints(this WebApplication app)
    {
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

            if (request.Password.Length < 6)
            {
                return Results.BadRequest(new
                {
                    message = "Şifre en az 6 karakter olmalıdır"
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
                        WHERE lower(btrim(email) COLLATE "C") = lower(@email COLLATE "C")
                    );
                    """;

                await using var checkEmailCommand =
                    new NpgsqlCommand(checkEmailSql, connection);

                checkEmailCommand.Parameters.AddWithValue(
                    "email",
                    address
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

                var insertUserSql = """
                    INSERT INTO users
                        (name, surname, phone, email, password_hash)
                    VALUES
                        (@name, @surname, @phone, lower(@email COLLATE "C"), @passwordHash)
                    RETURNING id;
                    """;

                await using var insertUserCommand =
                    new NpgsqlCommand(insertUserSql, connection);

                insertUserCommand.Parameters.AddWithValue(
                    "name",
                    name
                );

                insertUserCommand.Parameters.AddWithValue(
                    "surname",
                    surname
                );

                insertUserCommand.Parameters.AddWithValue("phone", NpgsqlTypes.NpgsqlDbType.Text,
                    string.IsNullOrEmpty(phone) ? DBNull.Value : phone);

                insertUserCommand.Parameters.AddWithValue(
                    "email",
                    address
                );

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
        });

        app.MapPost("/api/auth/login", async (
            LoginRequest request,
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
                        password_hash
                    FROM users
                    WHERE email = @email OR lower(btrim(email) COLLATE "C") = lower(@trimmed COLLATE "C")
                    ORDER BY (email = @email) DESC
                    LIMIT 2;
                    """;

                await using var command =
                    new NpgsqlCommand(sql, connection);

                command.Parameters.AddWithValue(
                    "email",
                    request.Email
                );
                command.Parameters.AddWithValue("trimmed", request.Email.Trim());

                await using var reader =
                    await command.ExecuteReaderAsync();

                if (!await reader.ReadAsync())
                {
                    return Results.Unauthorized();
                }

                var userId =
                    reader.GetInt32(0);

                var email =
                    reader.GetString(1);

                var passwordHash =
                    reader.GetString(2);

                if (email != request.Email && await reader.ReadAsync())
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

                var jwtKey =
                    configuration["Jwt:Key"];

                var claims = new[]
                {
                    new Claim(
                        ClaimTypes.NameIdentifier,
                        userId.ToString()
                    ),
                    new Claim(
                        ClaimTypes.Email,
                        email
                    )
                };

                var securityKey =
                    new SymmetricSecurityKey(
                        Encoding.UTF8.GetBytes(jwtKey!)
                    );

                var credentials =
                    new SigningCredentials(
                        securityKey,
                        SecurityAlgorithms.HmacSha256
                    );

                var token =
                    new JwtSecurityToken(
                        issuer: configuration["Jwt:Issuer"],
                        audience: configuration["Jwt:Audience"],
                        claims: claims,
                        expires: DateTime.UtcNow.AddHours(1),
                        signingCredentials: credentials
                    );

                var tokenString =
                    new JwtSecurityTokenHandler()
                        .WriteToken(token);

                return Results.Ok(new
                {
                    id = userId,
                    email = email,
                    token = tokenString,
                    message = "Giriş başarılı"
                });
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
        });
    }
}
