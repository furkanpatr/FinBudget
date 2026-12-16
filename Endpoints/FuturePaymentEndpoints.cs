using Npgsql;
using FinBudget.Api.Models;
using System.Security.Claims;
using FinBudget.Api.Helpers;

namespace FinBudget.Api.Endpoints;

public static class FuturePaymentEndpoints
{
    private const string EditablePayment = """
        WHERE id = @id
          AND user_id = @userId
          AND status = 'pending'
          AND NOT EXISTS (
              SELECT 1 FROM future_payment_history
              WHERE future_payment_id = @id
          );
        """;

    private static async Task<IResult> MutatePendingPaymentAsync(
        NpgsqlConnection connection, NpgsqlCommand mutation, int id, int userId, string successMessage)
    {
        // Serialize with pay/postpone. The write must be a separate statement
        // so it sees history committed while this SELECT waited for the row.
        await using var transaction = await connection.BeginTransactionAsync(
            System.Data.IsolationLevel.ReadCommitted);
        await using var guard = new NpgsqlCommand("""
            SELECT id FROM future_payments
            WHERE id = @id AND user_id = @userId
            FOR UPDATE;
            """, connection, transaction);
        guard.Parameters.AddWithValue("id", id);
        guard.Parameters.AddWithValue("userId", userId);
        if (await guard.ExecuteScalarAsync() is null)
            return Results.NotFound(new { message = "Gelecek ödeme bulunamadı" });

        mutation.Transaction = transaction;
        mutation.Parameters.AddWithValue("id", id);
        mutation.Parameters.AddWithValue("userId", userId);
        if (await mutation.ExecuteNonQueryAsync() == 0)
        {
            return Results.Conflict(new
            {
                message = "Ödenmiş veya işlem geçmişi bulunan bir ödeme değiştirilemez ya da silinemez."
            });
        }

        await transaction.CommitAsync();
        return Results.Ok(new { message = successMessage });
    }

    public static void MapFuturePaymentEndpoints(this WebApplication app)
    {
        app.MapGet("/api/future-payments", async (
            IConfiguration configuration,
            ClaimsPrincipal user,
            ILoggerFactory loggerFactory) =>
        {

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
                        planned_date,
                        status,
                        importance_level,
                        payment_method_id
                    FROM future_payments
                    WHERE user_id = @userId
                    ORDER BY planned_date;
                    """;

                await using var command =
                    new NpgsqlCommand(sql, connection);

                command.Parameters.AddWithValue("userId", userId);

                await using var reader =
                    await command.ExecuteReaderAsync();

                var futurePayments =
                    new List<FuturePaymentResponse>();

                while (await reader.ReadAsync())
                {
                    futurePayments.Add(
                        new FuturePaymentResponse(
                            reader.GetInt32(0),
                            reader.GetInt32(1),
                            reader.GetInt32(2),
                            reader.GetDecimal(3),
                            DateOnly.FromDateTime(reader.GetDateTime(4)),
                            reader.GetString(5),
                            reader.IsDBNull(6) ? null : reader.GetString(6),
                            reader.GetInt32(7)
                        )
                    );
                }

                return Results.Ok(futurePayments);
            }
            catch (Exception ex)
            {
                var logger = loggerFactory.CreateLogger(nameof(FuturePaymentEndpoints));

                logger.LogError(
                    "Future payment listing failed. ExceptionType: {ExceptionType}",
                    ex.GetType().Name
                );

                return Results.Problem(
                    "Gelecek ödemeler getirilirken beklenmeyen bir hata oluştu."
                );
            }
        })
        .RequireAuthorization();

        app.MapGet("/api/future-payments/{id}", async (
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
                        planned_date,
                        status,
                        importance_level,
                        payment_method_id
                    FROM future_payments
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
                        message = "Gelecek ödeme bulunamadı"
                    });
                }

                var futurePayment = new FuturePaymentResponse(
                    reader.GetInt32(0),
                    reader.GetInt32(1),
                    reader.GetInt32(2),
                    reader.GetDecimal(3),
                    DateOnly.FromDateTime(reader.GetDateTime(4)),
                    reader.GetString(5),
                    reader.IsDBNull(6) ? null : reader.GetString(6),
                    reader.GetInt32(7)
                );

                return Results.Ok(futurePayment);
            }
            catch (Exception ex)
            {
                var logger = loggerFactory.CreateLogger(nameof(FuturePaymentEndpoints));

                logger.LogError(
                    "Future payment retrieval failed. ExceptionType: {ExceptionType}",
                    ex.GetType().Name
                );

                return Results.Problem(
                    "Gelecek ödeme getirilirken beklenmeyen bir hata oluştu."
                );
            }
        })
        .RequireAuthorization();

        app.MapPost("/api/future-payments", async (
            FuturePaymentRequest request,
            IConfiguration configuration,
            ClaimsPrincipal user,
            ILoggerFactory loggerFactory) =>
        {

            if (!UserIdHelper.TryGetUserId(user, out var userId))
            {
                return Results.Unauthorized();
            }

            if (!Money.IsValid(request.Amount) ||
                request.CategoryId <= 0 ||
                request.PaymentMethodId <= 0)
            {
                return Results.BadRequest(new
                {
                    message = Money.ValidationMessage
                });
            }

            if (request.ImportanceLevel is not ("low" or "medium" or "high"))
            {
                return Results.BadRequest(new
                {
                    message = "ImportanceLevel low, medium veya high olmalıdır"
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
                    INSERT INTO future_payments
                        (user_id, category_id, amount, planned_date, status, importance_level, payment_method_id)
                    VALUES
                        (@userId, @categoryId, @amount, @plannedDate, 'pending', @importanceLevel, @paymentMethodId)
                    RETURNING id;
                    """;

                await using var command =
                    new NpgsqlCommand(sql, connection);

                command.Parameters.AddWithValue("userId", userId);
                command.Parameters.AddWithValue("categoryId", request.CategoryId);
                command.Parameters.AddWithValue("amount", request.Amount);
                command.Parameters.AddWithValue("plannedDate", request.PlannedDate);
                command.Parameters.AddWithValue("importanceLevel", request.ImportanceLevel);
                command.Parameters.AddWithValue("paymentMethodId", request.PaymentMethodId);

                var newId =
                    Convert.ToInt32(await command.ExecuteScalarAsync());

                return Results.Created(
                    $"/api/future-payments/{newId}",
                    new
                    {
                        id = newId,
                        message = "Gelecek ödeme başarıyla oluşturuldu"
                    }
                );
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
                var logger = loggerFactory.CreateLogger(nameof(FuturePaymentEndpoints));

                logger.LogError(
                    "Future payment creation failed. ExceptionType: {ExceptionType}",
                    ex.GetType().Name
                );

                return Results.Problem(
                    "Gelecek ödeme eklenirken beklenmeyen bir hata oluştu."
                );
            }
        })
        .RequireAuthorization();

        app.MapPut("/api/future-payments/{id}", async (
            int id,
            FuturePaymentUpdateRequest request,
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

            if (!Money.IsValid(request.Amount) ||
                request.CategoryId <= 0 ||
                request.PaymentMethodId <= 0)
            {
                return Results.BadRequest(new
                {
                    message = Money.ValidationMessage
                });
            }

            if (request.ImportanceLevel is not ("low" or "medium" or "high"))
            {
                return Results.BadRequest(new
                {
                    message = "ImportanceLevel low, medium veya high olmalıdır"
                });
            }

            try
            {
                var connectionString =
                    configuration.GetConnectionString("DefaultConnection");

                await using var connection =
                    new NpgsqlConnection(connectionString);

                await connection.OpenAsync();

                var sql = $"""
                    UPDATE future_payments
                    SET
                        category_id = @categoryId,
                        amount = @amount,
                        importance_level = @importanceLevel,
                        payment_method_id = @paymentMethodId
                    {EditablePayment}
                    """;

                await using var command =
                    new NpgsqlCommand(sql, connection);

                command.Parameters.AddWithValue("categoryId", request.CategoryId);
                command.Parameters.AddWithValue("amount", request.Amount);
                command.Parameters.AddWithValue("importanceLevel", request.ImportanceLevel);
                command.Parameters.AddWithValue("paymentMethodId", request.PaymentMethodId);

                return await MutatePendingPaymentAsync(connection, command, id, userId,
                    "Gelecek ödeme başarıyla güncellendi");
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
                var logger = loggerFactory.CreateLogger(nameof(FuturePaymentEndpoints));

                logger.LogError(
                    "Future payment update failed. ExceptionType: {ExceptionType}",
                    ex.GetType().Name
                );

                return Results.Problem(
                    "Gelecek ödeme güncellenirken beklenmeyen bir hata oluştu."
                );
            }
        })
        .RequireAuthorization();

        app.MapDelete("/api/future-payments/{id}", async (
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

                await using var command = new NpgsqlCommand(
                    $"DELETE FROM future_payments {EditablePayment}", connection);
                return await MutatePendingPaymentAsync(connection, command, id, userId,
                    "Gelecek ödeme başarıyla silindi");
            }
            catch (Exception ex)
            {
                var logger = loggerFactory.CreateLogger(nameof(FuturePaymentEndpoints));

                logger.LogError(
                    "Future payment deletion failed. ExceptionType: {ExceptionType}",
                    ex.GetType().Name
                );

                return Results.Problem(
                    "Gelecek ödeme silinirken beklenmeyen bir hata oluştu."
                );
            }
        })
        .RequireAuthorization();

        app.MapPatch("/api/future-payments/{id:int}/postpone", async (
            int id,
            FuturePaymentPostponeRequest request,
            IConfiguration configuration,
            ClaimsPrincipal user,
            ILoggerFactory loggerFactory) =>
        {
            if (id <= 0)
            {
                return Results.BadRequest(new
                {
                    message = "Id geçerli olmalıdır"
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

                await using var transaction =
                    await connection.BeginTransactionAsync();

                var selectSql = """
                    SELECT
                        planned_date,
                        importance_level,
                        status
                    FROM future_payments
                    WHERE id = @id
                    AND user_id = @userId
                    FOR UPDATE;
                    """;

                await using var selectCommand =
                    new NpgsqlCommand(selectSql, connection, transaction);

                selectCommand.Parameters.AddWithValue("id", id);
                selectCommand.Parameters.AddWithValue("userId", userId);

                DateOnly oldPlannedDate;
                string importanceLevel;
                string status;

                await using (var reader =
                    await selectCommand.ExecuteReaderAsync())
                {
                    if (!await reader.ReadAsync())
                    {
                        return Results.NotFound(new
                        {
                            message = "Gelecek ödeme bulunamadı"
                        });
                    }

                    oldPlannedDate = reader.GetFieldValue<DateOnly>(0);
                    importanceLevel = reader.GetString(1);
                    status = reader.GetString(2);
                }

                if (status == "paid")
                {
                    return Results.BadRequest(new
                    {
                        message = "Ödenmiş bir ödeme ertelenemez"
                    });
                }

                if (request.NewPlannedDate <= oldPlannedDate)
                {
                    return Results.BadRequest(new
                    {
                        message = "Yeni ödeme tarihi mevcut ödeme tarihinden ileri olmalıdır"
                    });
                }
                var historySql = """
                    INSERT INTO future_payment_history
                        (future_payment_id, user_id, action,
                        old_planned_date, new_planned_date, importance_level)
                    VALUES
                        (@futurePaymentId, @userId, 'postponed',
                        @oldPlannedDate, @newPlannedDate, @importanceLevel);
                    """;

                await using var historyCommand =
                    new NpgsqlCommand(historySql, connection, transaction);

                historyCommand.Parameters.AddWithValue("futurePaymentId", id);
                historyCommand.Parameters.AddWithValue("userId", userId);
                historyCommand.Parameters.AddWithValue("oldPlannedDate", oldPlannedDate);
                historyCommand.Parameters.AddWithValue("newPlannedDate", request.NewPlannedDate);
                historyCommand.Parameters.AddWithValue("importanceLevel", importanceLevel);

                await historyCommand.ExecuteNonQueryAsync();

                var updateSql = """
                    UPDATE future_payments
                    SET planned_date = @newPlannedDate
                    WHERE id = @id
                    AND user_id = @userId;
                    """;

                await using var updateCommand =
                    new NpgsqlCommand(updateSql, connection, transaction);

                updateCommand.Parameters.AddWithValue(
                    "newPlannedDate", request.NewPlannedDate);

                updateCommand.Parameters.AddWithValue("id", id);
                updateCommand.Parameters.AddWithValue("userId", userId);

                await updateCommand.ExecuteNonQueryAsync();

                await transaction.CommitAsync();

                return Results.Ok(new
                {
                    message = "Ödeme tarihi başarıyla ertelendi"
                });
            }
            catch (Exception ex)
            {
                var logger = loggerFactory.CreateLogger(nameof(FuturePaymentEndpoints));

                logger.LogError(
                    "Future payment postponement failed. ExceptionType: {ExceptionType}",
                    ex.GetType().Name
                );

                return Results.Problem(
                    "Ödeme ertelenirken beklenmeyen bir hata oluştu."
                );
            }
        })
        .RequireAuthorization();

        app.MapPatch("/api/future-payments/{id:int}/pay", async (
            int id,
            IConfiguration configuration,
            ClaimsPrincipal user,
            ILoggerFactory loggerFactory) =>
        {
            if (id <= 0)
            {
                return Results.BadRequest(new
                {
                    message = "Id geçerli olmalıdır"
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

                await using var transaction =
                    await connection.BeginTransactionAsync();

                var selectSql = """
                    SELECT
                        planned_date,
                        importance_level,
                        status
                    FROM future_payments
                    WHERE id = @id
                    AND user_id = @userId
                    FOR UPDATE;
                    """;

                await using var selectCommand =
                    new NpgsqlCommand(selectSql, connection, transaction);

                selectCommand.Parameters.AddWithValue("id", id);
                selectCommand.Parameters.AddWithValue("userId", userId);

                DateOnly plannedDate;
                string importanceLevel;
                string status;

                await using (var reader =
                    await selectCommand.ExecuteReaderAsync())
                {
                    if (!await reader.ReadAsync())
                    {
                        return Results.NotFound(new
                        {
                            message = "Gelecek ödeme bulunamadı"
                        });
                    }

                    plannedDate = reader.GetFieldValue<DateOnly>(0);
                    importanceLevel = reader.GetString(1);
                    status = reader.GetString(2);
                }

                if (status == "paid")
                {
                    return Results.BadRequest(new
                    {
                        message = "Ödeme zaten paid durumunda"
                    });
                }
                var historySql = """
                    INSERT INTO future_payment_history
                        (future_payment_id, user_id, action,
                        old_planned_date, new_planned_date, importance_level)
                    VALUES
                        (@futurePaymentId, @userId, 'paid',
                        @oldPlannedDate, NULL, @importanceLevel);
                    """;

                await using var historyCommand =
                    new NpgsqlCommand(historySql, connection, transaction);

                historyCommand.Parameters.AddWithValue("futurePaymentId", id);
                historyCommand.Parameters.AddWithValue("userId", userId);
                historyCommand.Parameters.AddWithValue("oldPlannedDate", plannedDate);
                historyCommand.Parameters.AddWithValue("importanceLevel", importanceLevel);

                await historyCommand.ExecuteNonQueryAsync();

                var updateSql = """
                    UPDATE future_payments
                    SET status = 'paid'
                    WHERE id = @id
                    AND user_id = @userId;
                    """;

                await using var updateCommand =
                    new NpgsqlCommand(updateSql, connection, transaction);

                updateCommand.Parameters.AddWithValue("id", id);
                updateCommand.Parameters.AddWithValue("userId", userId);

                await updateCommand.ExecuteNonQueryAsync();

                await transaction.CommitAsync();

                return Results.Ok(new
                {
                    message = "Ödeme başarıyla paid olarak işaretlendi"
                });
            }
            catch (Exception ex)
            {
                var logger = loggerFactory.CreateLogger(nameof(FuturePaymentEndpoints));

                logger.LogError(
                    "Marking future payment as paid failed. ExceptionType: {ExceptionType}",
                    ex.GetType().Name
                );

                return Results.Problem(
                    "Ödeme işaretlenirken beklenmeyen bir hata oluştu."
                );
            }
        })
        .RequireAuthorization();
    }
}
