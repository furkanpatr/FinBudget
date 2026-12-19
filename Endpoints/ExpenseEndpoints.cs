using FinBudget.Api.Services;
using Npgsql;
using FinBudget.Api.Models;
using System.Security.Claims;
using FinBudget.Api.Helpers;

namespace FinBudget.Api.Endpoints;

public static class ExpenseEndpoints
{
    private static async Task<IResult?> CheckExpenseAsync(
        NpgsqlConnection db, NpgsqlTransaction tx, int id, int userId)
    {
        await using var guard = new NpgsqlCommand(
            "SELECT id FROM expenses WHERE id=@id AND user_id=@uid FOR UPDATE", db, tx);
        guard.Parameters.AddWithValue("id", id);
        guard.Parameters.AddWithValue("uid", userId);
        if (await guard.ExecuteScalarAsync() == null)
            return Results.NotFound(new { message = "Harcama bulunamadı" });

        // Kilidi beklerken tamamlanan eşleştirmeleri yeni sorguda görebiliriz.
        await using var linked = new NpgsqlCommand(
            "SELECT 1 FROM payment_expenses WHERE expense_id=@id", db, tx);
        linked.Parameters.AddWithValue("id", id);
        if (await linked.ExecuteScalarAsync() != null)
            return Results.Conflict(new { message = "Ödemeye bağlı gider değiştirilemez veya silinemez." });
        return null;
    }

    public static void MapExpenseEndpoints(this WebApplication app)
    {
        app.MapGet("/api/expenses", async (
            int? limit, int? offset, decimal? amount,
            IConfiguration configuration,
            ClaimsPrincipal user,
            ILoggerFactory loggerFactory) =>
        {

            if (!UserIdHelper.TryGetUserId(user, out var userId))
            {
                return Results.Unauthorized();
            }


            if (!ListPage.Valid(limit, offset)) return ListPage.Invalid();
            if (amount.HasValue && !Money.IsValid(amount.Value))
                return Results.BadRequest(new { message = Money.ValidationMessage });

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
                        category_id,
                        amount,
                        date,
                        place,
                        description,
                        payment_method_id,
                        (SELECT future_payment_id FROM payment_expenses WHERE expense_id = expenses.id),
                        account_id, (SELECT name FROM accounts WHERE id=expenses.account_id AND user_id=expenses.user_id),
                        card_id, (SELECT name FROM cards WHERE id=expenses.card_id AND user_id=expenses.user_id),
                        installment_count
                    FROM expenses
                    WHERE user_id = @userId
                      AND (@amount IS NULL OR amount = @amount)
                    ORDER BY id LIMIT @limit OFFSET @offset;
                    """;

                await using var command =
                    new NpgsqlCommand(sql, connection);

                ListPage.Bind(command, limit, offset);
                command.Parameters.Add("amount", NpgsqlTypes.NpgsqlDbType.Numeric).Value = (object?)amount ?? DBNull.Value;
                command.Parameters.AddWithValue("userId", userId);

                await using var reader =
                    await command.ExecuteReaderAsync();

                var expenses = new List<ExpenseResponse>();

                while (await reader.ReadAsync())
                {
                    expenses.Add(new ExpenseResponse(
                        reader.GetInt32(0),
                        reader.GetInt32(1),
                        reader.GetInt32(2),
                        reader.GetDecimal(3),
                        DateOnly.FromDateTime(reader.GetDateTime(4)),
                        reader.IsDBNull(5) ? null : reader.GetString(5),
                        reader.IsDBNull(6) ? null : reader.GetString(6),
                        reader.GetInt32(7),
                        reader.IsDBNull(8) ? null : reader.GetInt32(8),
                        reader.IsDBNull(9) ? null : reader.GetInt32(9),
                        reader.IsDBNull(10) ? null : reader.GetString(10),
                        reader.IsDBNull(11) ? null : reader.GetInt32(11),
                        reader.IsDBNull(12) ? null : reader.GetString(12),
                        reader.GetInt16(13)
                    ));
                }

                return Results.Ok(expenses);
            }
            catch (Exception ex)
            {
                var logger = loggerFactory.CreateLogger("ExpenseEndpoints");

                logger.LogError(
                    "Expense listing failed. ExceptionType: {ExceptionType}",
                    ex.GetType().Name
                );

                return Results.Problem(
                    "Harcamalar getirilirken beklenmeyen bir hata oluştu."
                );
            }
        })
        .RequireAuthorization();

        app.MapGet("/api/expenses/{id}", async (
            int id,
            IConfiguration configuration,
            ClaimsPrincipal user,
            ILoggerFactory loggerFactory) =>
        {
            if (id <= 0)
            {
                return Results.BadRequest(new
                {
                    message = "Id 0'dan büyük olmalıdır"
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
                    SELECT
                        id,
                        user_id,
                        category_id,
                        amount,
                        date,
                        place,
                        description,
                        payment_method_id,
                        (SELECT future_payment_id FROM payment_expenses WHERE expense_id = expenses.id),
                        account_id, (SELECT name FROM accounts WHERE id=expenses.account_id AND user_id=expenses.user_id),
                        card_id, (SELECT name FROM cards WHERE id=expenses.card_id AND user_id=expenses.user_id),
                        installment_count
                    FROM expenses
                    WHERE id = @id
                      AND user_id = @userId;
                    """;

                await using var command =
                    new NpgsqlCommand(sql, connection);

                command.Parameters.AddWithValue("id", id);
                command.Parameters.AddWithValue("userId", userId);

                await using var reader =
                    await command.ExecuteReaderAsync();

                if (!await reader.ReadAsync())
                {
                    return Results.NotFound(new
                    {
                        message = "Harcama bulunamadı"
                    });
                }

                var expense = new ExpenseResponse(
                    reader.GetInt32(0),
                    reader.GetInt32(1),
                    reader.GetInt32(2),
                    reader.GetDecimal(3),
                    DateOnly.FromDateTime(reader.GetDateTime(4)),
                    reader.IsDBNull(5) ? null : reader.GetString(5),
                    reader.IsDBNull(6) ? null : reader.GetString(6),
                    reader.GetInt32(7),
                    reader.IsDBNull(8) ? null : reader.GetInt32(8),
                    reader.IsDBNull(9) ? null : reader.GetInt32(9),
                    reader.IsDBNull(10) ? null : reader.GetString(10),
                    reader.IsDBNull(11) ? null : reader.GetInt32(11),
                    reader.IsDBNull(12) ? null : reader.GetString(12),
                    reader.GetInt16(13)
                );

                return Results.Ok(expense);
            }
            catch (Exception ex)
            {
                var logger = loggerFactory.CreateLogger("ExpenseEndpoints");

                logger.LogError(
                    "Expense retrieval failed. ExceptionType: {ExceptionType}",
                    ex.GetType().Name
                );

                return Results.Problem(
                    "Harcama getirilirken beklenmeyen bir hata oluştu."
                );
            }
        })
        .RequireAuthorization();

        app.MapPost("/api/expenses", async (
            ExpenseRequest expense,
            HttpRequest httpRequest,
            IConfiguration configuration,
            ClaimsPrincipal user,
            ILoggerFactory loggerFactory) =>
        {

            if (!UserIdHelper.TryGetUserId(user, out var userId))
            {
                return Results.Unauthorized();
            }

            var source = new PaymentSource(expense.AccountId, expense.CardId, expense.InstallmentCount);
            var method = source.ResolveMethod(expense.PaymentMethodId);
            if (!FinancialDate.Fits(expense.Date, expense.InstallmentCount ?? 1) &&
                expense.InstallmentCount is null or (>= 1 and <= 120)) return FinancialDate.Invalid();
            if (!Money.IsValid(expense.Amount) ||
                expense.CategoryId <= 0 ||
                method <= 0)
            {
                return Results.BadRequest(new
                {
                    message = Money.ValidationMessage
                });
            }

            if (!source.IsValid(method, expense.Amount, expense.Date))
                return Results.BadRequest(new { message = "Hesap, kart, ödeme yöntemi veya taksit sayısını kontrol edin." });

            if (string.IsNullOrWhiteSpace(expense.Place))
            {
                return Results.BadRequest(new
                {
                    message = "Yer bilgisi boş olamaz"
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
                var creation = new CreateRequest(userId, "/api/expenses", "Harcama başarıyla eklendi");
                if (await creation.CheckAsync(httpRequest, expense, tx) is { } prior) return prior;

                if (!await source.IsActiveAsync(connection, tx, userId, default))
                    return Results.BadRequest(new { message = "Hesap veya kart bulunamadı ya da arşivde." });
                var sql = """
                    INSERT INTO expenses
                        (user_id, category_id, amount, date, place, description, payment_method_id, account_id, card_id, installment_count)
                    VALUES
                        (@userId, @categoryId, @amount, @date, @place, @description, @paymentMethodId, @account, @card, COALESCE(@parts,1))
                    RETURNING id;
                    """;

                await using var command =
                    new NpgsqlCommand(sql, connection, tx);

                command.Parameters.AddWithValue("userId", userId);
                command.Parameters.AddWithValue("categoryId", expense.CategoryId);
                command.Parameters.AddWithValue("amount", expense.Amount);
                command.Parameters.AddWithValue("date", expense.Date);
                command.Parameters.AddWithValue("place", expense.Place);
                command.Parameters.AddWithValue("description", expense.Description ?? "");
                source.Bind(command);
                command.Parameters.AddWithValue("paymentMethodId", method);

                var newId =
                    (int)(await command.ExecuteScalarAsync())!;

                return await creation.CommitAsync(tx, newId);
            }
            catch (PostgresException ex) when (ex.SqlState == "23503")
            {
                return Results.BadRequest(new
                {
                    message = "Gönderilen CategoryId veya PaymentMethodId geçerli değil"
                });
            }
            catch (Exception ex)
            {
                var logger = loggerFactory.CreateLogger("ExpenseEndpoints");

                logger.LogError(
                    "Expense creation failed. ExceptionType: {ExceptionType}",
                    ex.GetType().Name
                );

                return Results.Problem(
                    "Harcama eklenirken beklenmeyen bir hata oluştu."
                );
            }
        })
        .RequireAuthorization();

        app.MapPut("/api/expenses/{id}", async (
            int id,
            ExpenseRequest expense,
            IConfiguration configuration,
            ClaimsPrincipal user,
            ILoggerFactory loggerFactory) =>
        {
            if (id <= 0)
            {
                return Results.BadRequest(new
                {
                    message = "Id 0'dan büyük olmalıdır"
                });
            }

            if (!UserIdHelper.TryGetUserId(user, out var userId))
            {
                return Results.Unauthorized();
            }

            var source = new PaymentSource(expense.AccountId, expense.CardId, expense.InstallmentCount);
            var method = source.ResolveMethod(expense.PaymentMethodId);
            if (!FinancialDate.Fits(expense.Date, expense.InstallmentCount ?? 1) &&
                expense.InstallmentCount is null or (>= 1 and <= 120)) return FinancialDate.Invalid();
            if (!Money.IsValid(expense.Amount) ||
                expense.CategoryId <= 0 ||
                method <= 0)
            {
                return Results.BadRequest(new
                {
                    message = Money.ValidationMessage
                });
            }

            if (!source.IsValid(method, expense.Amount, expense.Date))
                return Results.BadRequest(new { message = "Hesap, kart, ödeme yöntemi veya taksit sayısını kontrol edin." });

            if (string.IsNullOrWhiteSpace(expense.Place))
            {
                return Results.BadRequest(new
                {
                    message = "Yer bilgisi boş olamaz"
                });
            }

            try
            {
                var connectionString =
                    configuration.GetConnectionString("DefaultConnection");

                await using var connection =
                    new NpgsqlConnection(connectionString);

                await connection.OpenAsync();
                await using var tx = await connection.BeginTransactionAsync();
                var error = await CheckExpenseAsync(connection, tx, id, userId);
                if (error != null) return error;

                if (!await source.IsActiveAsync(connection, tx, userId, default))
                    return Results.BadRequest(new { message = "Hesap veya kart bulunamadı ya da arşivde." });
                if (expense.InstallmentCount == null && method == 3)
                {
                    await using var prior = new NpgsqlCommand("SELECT installment_count FROM expenses WHERE id=@id AND user_id=@uid", connection, tx);
                    prior.Parameters.AddWithValue("id", id);
                    prior.Parameters.AddWithValue("uid", userId);
                    if (!PaymentSource.ValidCount((short)(await prior.ExecuteScalarAsync())!, expense.Amount, expense.Date))
                        return Results.BadRequest(new { message = "Tutar veya tarih taksit planına uygun değil." });
                }
                var sql = """
                    UPDATE expenses
                    SET
                        category_id = @categoryId,
                        amount = @amount,
                        date = @date,
                        place = @place,
                        description = @description,
                        payment_method_id = @paymentMethodId,
                        account_id = CASE WHEN @clearSource OR @card IS NOT NULL OR @paymentMethodId=3 THEN NULL
                                          ELSE COALESCE(@account,account_id) END,
                        card_id = CASE WHEN @clearSource OR @account IS NOT NULL OR @paymentMethodId<>3 THEN NULL
                                       ELSE COALESCE(@card,card_id) END,
                        installment_count = CASE WHEN @paymentMethodId<>3 THEN 1
                                                 ELSE COALESCE(@parts,installment_count) END
                    WHERE id = @id
                      AND user_id = @userId;
                    """;

                await using var command =
                    new NpgsqlCommand(sql, connection, tx);

                command.Parameters.AddWithValue("id", id);
                command.Parameters.AddWithValue("userId", userId);
                command.Parameters.AddWithValue("categoryId", expense.CategoryId);
                command.Parameters.AddWithValue("amount", expense.Amount);
                command.Parameters.AddWithValue("date", expense.Date);
                command.Parameters.AddWithValue("place", expense.Place);
                command.Parameters.AddWithValue("description", expense.Description ?? "");
                source.Bind(command);
                command.Parameters.AddWithValue("clearSource", expense.ClearSource);
                command.Parameters.AddWithValue("paymentMethodId", method);

                var affectedRows =
                    await command.ExecuteNonQueryAsync();

                if (affectedRows == 0)
                {
                    return Results.NotFound(new
                    {
                        message = "Harcama bulunamadı"
                    });
                }

                await tx.CommitAsync();
                return Results.Ok(new
                {
                    message = "Harcama başarıyla güncellendi"
                });
            }
            catch (PostgresException ex) when (ex.SqlState == "23503")
            {
                return Results.BadRequest(new
                {
                    message = "Gönderilen CategoryId veya PaymentMethodId geçerli değil"
                });
            }
            catch (Exception ex)
            {
                var logger = loggerFactory.CreateLogger("ExpenseEndpoints");

                logger.LogError(
                    "Expense update failed. ExceptionType: {ExceptionType}",
                    ex.GetType().Name
                );

                return Results.Problem(
                    "Harcama güncellenirken beklenmeyen bir hata oluştu."
                );
            }
        })
        .RequireAuthorization();

        app.MapDelete("/api/expenses/{id}", async (
            int id,
            IConfiguration configuration,
            ClaimsPrincipal user,
            ILoggerFactory loggerFactory) =>
        {
            if (id <= 0)
            {
                return Results.BadRequest(new
                {
                    message = "Id 0'dan büyük olmalıdır"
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
                await using var tx = await connection.BeginTransactionAsync();
                var error = await CheckExpenseAsync(connection, tx, id, userId);
                if (error != null) return error;

                var sql = """
                    DELETE FROM expenses
                    WHERE id = @id
                      AND user_id = @userId;
                    """;

                await using var command =
                    new NpgsqlCommand(sql, connection, tx);

                command.Parameters.AddWithValue("id", id);
                command.Parameters.AddWithValue("userId", userId);

                var affectedRows =
                    await command.ExecuteNonQueryAsync();

                if (affectedRows == 0)
                {
                    return Results.NotFound(new
                    {
                        message = "Harcama bulunamadı"
                    });
                }

                await tx.CommitAsync();
                return Results.Ok(new
                {
                    message = "Harcama başarıyla silindi"
                });
            }
            catch (Exception ex)
            {
                var logger = loggerFactory.CreateLogger("ExpenseEndpoints");

                logger.LogError(
                    "Expense deletion failed. ExceptionType: {ExceptionType}",
                    ex.GetType().Name
                );

                return Results.Problem(
                    "Harcama silinirken beklenmeyen bir hata oluştu."
                );
            }
        })
        .RequireAuthorization();
    }
}
