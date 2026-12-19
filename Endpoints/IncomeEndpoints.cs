using FinBudget.Api.Services;
using Npgsql;
using FinBudget.Api.Models;
using System.Security.Claims;
using FinBudget.Api.Helpers;

namespace FinBudget.Api.Endpoints;

public static class IncomeEndpoints
{
    public static void MapIncomeEndpoints(this WebApplication app)
    {
        app.MapGet("/api/incomes", async (
            int? limit, int? offset,
            IConfiguration configuration,
            ClaimsPrincipal user,
            ILoggerFactory loggerFactory) =>
        {

            if (!UserIdHelper.TryGetUserId(user, out var userId))
            {
                return Results.Unauthorized();
            }

            if (!ListPage.Valid(limit, offset)) return ListPage.Invalid();

            try
            {
                var connectionString =
                    configuration.GetConnectionString("DefaultConnection");

                await using var connection =
                    new NpgsqlConnection(connectionString);

                await connection.OpenAsync();

                var sql = """
                    SELECT
                        id,
                        user_id,
                        income_category_id,
                        amount,
                        date,
                        description, account_id,
                        (SELECT name FROM accounts WHERE id=incomes.account_id AND user_id=incomes.user_id)
                    FROM incomes
                    WHERE user_id = @userId
                    ORDER BY id LIMIT @limit OFFSET @offset;
                    """;

                await using var command =
                    new NpgsqlCommand(sql, connection);

                ListPage.Bind(command, limit, offset);
                command.Parameters.AddWithValue("userId", userId);

                await using var reader =
                    await command.ExecuteReaderAsync();

                var incomes = new List<IncomeResponse>();

                while (await reader.ReadAsync())
                {
                    incomes.Add(new IncomeResponse(
                        reader.GetInt32(0),
                        reader.GetInt32(1),
                        reader.GetInt32(2),
                        reader.GetDecimal(3),
                        DateOnly.FromDateTime(reader.GetDateTime(4)),
                        reader.IsDBNull(5) ? null : reader.GetString(5),
                        reader.IsDBNull(6) ? null : reader.GetInt32(6),
                        reader.IsDBNull(7) ? null : reader.GetString(7)
                    ));
                }

                return Results.Ok(incomes);
            }
            catch (Exception ex)
            {
                var logger = loggerFactory.CreateLogger("IncomeEndpoints");

                logger.LogError(
                    "Income listing failed. ExceptionType: {ExceptionType}",
                    ex.GetType().Name
                );

                return Results.Problem(
                    "Gelirler getirilirken beklenmeyen bir hata oluştu."
                );
            }
        })
        .RequireAuthorization();

        app.MapPost("/api/incomes", async (
            IncomeRequest income,
            HttpRequest httpRequest,
            IConfiguration configuration,
            ClaimsPrincipal user,
            ILoggerFactory loggerFactory) =>
        {

            if (!UserIdHelper.TryGetUserId(user, out var userId))
            {
                return Results.Unauthorized();
            }

            if (!FinancialDate.Valid(income.Date)) return FinancialDate.Invalid();
            if (!Money.IsValid(income.Amount) ||
                income.IncomeCategoryId <= 0)
            {
                return Results.BadRequest(new
                {
                    message = Money.ValidationMessage
                });
            }

            try
            {
                var connectionString =
                    configuration.GetConnectionString("DefaultConnection");

                await using var connection =
                    new NpgsqlConnection(connectionString);

                await connection.OpenAsync();
                await using var tx = await connection.BeginTransactionAsync(System.Data.IsolationLevel.ReadCommitted);
                var creation = new CreateRequest(userId, "/api/incomes", "Gelir başarıyla eklendi");
                if (await creation.CheckAsync(httpRequest, income, tx) is { } prior) return prior;

                var sql = """
                    INSERT INTO incomes
                        (user_id, income_category_id, amount, date, description, account_id)
                    VALUES
                        (@userId, @incomeCategoryId, @amount, @date, @description, @account)
                    RETURNING id;
                    """;

                await using var command =
                    new NpgsqlCommand(sql, connection, tx);

                command.Parameters.AddWithValue("userId", userId);
                command.Parameters.AddWithValue(
                    "incomeCategoryId",
                    income.IncomeCategoryId);
                var source = new PaymentSource(income.AccountId, null, null);
                if (!await source.IsActiveAsync(connection, tx, userId, default))
                    return Results.BadRequest(new { message = "Hesap bulunamadı veya arşivde." });
                source.Bind(command);
                command.Parameters.AddWithValue("amount", income.Amount);
                command.Parameters.AddWithValue("date", income.Date);
                command.Parameters.AddWithValue(
                    "description",
                    (object?)income.Description ?? DBNull.Value);

                var newId =
                    (int)(await command.ExecuteScalarAsync())!;

                return await creation.CommitAsync(tx, newId);
            }
            catch (PostgresException ex) when (ex.SqlState == "23503")
            {
                return Results.BadRequest(new
                {
                    message = "Gönderilen IncomeCategoryId geçerli değil"
                });
            }
            catch (Exception ex)
            {
                var logger = loggerFactory.CreateLogger("IncomeEndpoints");

                logger.LogError(
                    "Income creation failed. ExceptionType: {ExceptionType}",
                    ex.GetType().Name
                );

                return Results.Problem(
                    "Gelir eklenirken beklenmeyen bir hata oluştu."
                );
            }
        })
        .RequireAuthorization();

        app.MapPut("/api/incomes/{id}", async (
            int id,
            IncomeRequest income,
            IConfiguration configuration,
            ClaimsPrincipal user,
            ILoggerFactory loggerFactory) =>
        {
            if (id <= 0)
            {
                return Results.BadRequest(new
                {
                    message = "Geçerli bir gelir ID değeri gönderilmelidir"
                });
            }

            if (!UserIdHelper.TryGetUserId(user, out var userId))
            {
                return Results.Unauthorized();
            }

            if (!FinancialDate.Valid(income.Date)) return FinancialDate.Invalid();
            if (!Money.IsValid(income.Amount) ||
                income.IncomeCategoryId <= 0)
            {
                return Results.BadRequest(new
                {
                    message = Money.ValidationMessage
                });
            }

            try
            {
                var connectionString =
                    configuration.GetConnectionString("DefaultConnection");

                await using var connection =
                    new NpgsqlConnection(connectionString);

                await connection.OpenAsync();

                var sql = """
                    UPDATE incomes
                    SET
                        income_category_id = @incomeCategoryId,
                        amount = @amount,
                        date = @date,
                        description = @description,
                        account_id = CASE WHEN @clearSource THEN NULL ELSE COALESCE(@account, account_id) END
                    WHERE id = @id
                    AND user_id = @userId;
                    """;

                await using var command =
                    new NpgsqlCommand(sql, connection);

                command.Parameters.AddWithValue("id", id);
                command.Parameters.AddWithValue("clearSource", income.ClearSource);
                command.Parameters.AddWithValue("userId", userId);
                command.Parameters.AddWithValue(
                    "incomeCategoryId",
                    income.IncomeCategoryId);
                var source = new PaymentSource(income.AccountId, null, null);
                if (!await source.IsActiveAsync(connection, null, userId, default))
                    return Results.BadRequest(new { message = "Hesap bulunamadı veya arşivde." });
                source.Bind(command);
                command.Parameters.AddWithValue("amount", income.Amount);
                command.Parameters.AddWithValue("date", income.Date);
                command.Parameters.AddWithValue(
                    "description",
                    (object?)income.Description ?? DBNull.Value);

                var affectedRows =
                    await command.ExecuteNonQueryAsync();

                if (affectedRows == 0)
                {
                    return Results.NotFound(new
                    {
                        message = "Gelir bulunamadı"
                    });
                }

                return Results.Ok(new
                {
                    message = "Gelir başarıyla güncellendi"
                });
            }
            catch (PostgresException ex) when (ex.SqlState == "23503")
            {
                return Results.BadRequest(new
                {
                    message = "Gönderilen IncomeCategoryId geçerli değil"
                });
            }
            catch (Exception ex)
            {
                var logger = loggerFactory.CreateLogger("IncomeEndpoints");

                logger.LogError(
                    "Income update failed. ExceptionType: {ExceptionType}",
                    ex.GetType().Name
                );

                return Results.Problem(
                    "Gelir güncellenirken beklenmeyen bir hata oluştu."
                );
            }
        })
        .RequireAuthorization();

        app.MapDelete("/api/incomes/{id}", async (
            int id,
            IConfiguration configuration,
            ClaimsPrincipal user,
            ILoggerFactory loggerFactory) =>
        {
            if (id <= 0)
            {
                return Results.BadRequest(new
                {
                    message = "Geçerli bir gelir ID değeri gönderilmelidir"
                });
            }

            if (!UserIdHelper.TryGetUserId(user, out var userId))
            {
                return Results.Unauthorized();
            }

            try
            {
                var connectionString =
                    configuration.GetConnectionString("DefaultConnection");

                await using var connection =
                    new NpgsqlConnection(connectionString);

                await connection.OpenAsync();

                var sql = """
                    DELETE FROM incomes
                    WHERE id = @id
                    AND user_id = @userId;
                    """;

                await using var command =
                    new NpgsqlCommand(sql, connection);

                command.Parameters.AddWithValue("id", id);
                command.Parameters.AddWithValue("userId", userId);

                var affectedRows =
                    await command.ExecuteNonQueryAsync();

                if (affectedRows == 0)
                {
                    return Results.NotFound(new
                    {
                        message = "Gelir bulunamadı"
                    });
                }

                return Results.Ok(new
                {
                    message = "Gelir başarıyla silindi"
                });
            }
            catch (Exception ex)
            {
                var logger = loggerFactory.CreateLogger("IncomeEndpoints");

                logger.LogError(
                    "Income deletion failed. ExceptionType: {ExceptionType}",
                    ex.GetType().Name
                );

                return Results.Problem(
                    "Gelir silinirken beklenmeyen bir hata oluştu."
                );
            }
        })
        .RequireAuthorization();

    }
}
