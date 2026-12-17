using FinBudget.Api.Services;
using Npgsql;
using FinBudget.Api.Models;
using System.Security.Claims;
using FinBudget.Api.Helpers;

namespace FinBudget.Api.Endpoints;

public static class FuturePaymentEndpoints
{
    public record PayRequest(DateOnly? Date = null, int? ExistingExpenseId = null, bool SeparatePurchase = false,
        int? AccountId = null, int? CardId = null, int? InstallmentCount = null);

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
        // Kilit beklerken eklenen ödeme geçmişini görebilmek için güncellemeyi ayrı bir sorguda yapıyoruz.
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
        app.MapGet("/api/future-payments/history", async (ClaimsPrincipal user, IConfiguration config,
            HttpResponse response, CancellationToken ct) =>
        {
            if (!UserIdHelper.TryGetUserId(user, out var uid)) return Results.Unauthorized();
            response.Headers.CacheControl = "no-store";
            await using var db = new NpgsqlConnection(config.GetConnectionString("DefaultConnection"));
            await db.OpenAsync(ct);
            await using var cmd = new NpgsqlCommand("""
                SELECT h.future_payment_id, h.action, h.old_planned_date, h.new_planned_date, h.created_at
                FROM future_payment_history h
                WHERE h.user_id = @uid ORDER BY h.created_at DESC, h.id DESC
                """, db);
            cmd.Parameters.AddWithValue("uid", uid);
            var history = new List<object>();
            await using var reader = await cmd.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
                history.Add(new {
                    futurePaymentId = reader.IsDBNull(0) ? (int?)null : reader.GetInt32(0),
                    action = reader.GetString(1),
                    oldPlannedDate = reader.GetFieldValue<DateOnly>(2),
                    newPlannedDate = reader.IsDBNull(3) ? (DateOnly?)null : reader.GetFieldValue<DateOnly>(3),
                    createdAt = reader.GetDateTime(4)
                });
            return Results.Ok(history);
        }).RequireAuthorization();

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
                        payment_method_id,
                        (SELECT expense_id FROM payment_expenses WHERE future_payment_id = future_payments.id)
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
                            reader.GetInt32(7),
                            reader.IsDBNull(8) ? null : reader.GetInt32(8)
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
                        payment_method_id,
                        (SELECT expense_id FROM payment_expenses WHERE future_payment_id = future_payments.id)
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
                    reader.GetInt32(7),
                    reader.IsDBNull(8) ? null : reader.GetInt32(8)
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
            ILoggerFactory loggerFactory, CancellationToken ct) =>
        {
            if (id <= 0) return Results.BadRequest(new { message = "Id geçerli olmalıdır" });
            if (!UserIdHelper.TryGetUserId(user, out var userId)) return Results.Unauthorized();
            try
            {
                await using var db = new NpgsqlConnection(configuration.GetConnectionString("DefaultConnection"));
                await db.OpenAsync(ct);
                await using var tx = await db.BeginTransactionAsync(ct);
                var service = new PaymentService(db, tx, userId);
                var plans = await service.LockAsync([id], ct);
                if (!plans.TryGetValue(id, out var plan))
                    return Results.NotFound(new { message = "Gelecek ödeme bulunamadı" });
                if (plan.Paid)
                    return Results.BadRequest(new { message = "Ödenmiş bir ödeme ertelenemez" });
                if (!await service.PostponeAsync(plan, request.NewPlannedDate, ct))
                    return Results.BadRequest(new { message = "Yeni ödeme tarihi mevcut ödeme tarihinden ileri olmalıdır" });

                await tx.CommitAsync(ct);
                return Results.Ok(new { message = "Ödeme tarihi başarıyla ertelendi" });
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
            int id, PayRequest? request, IConfiguration configuration,
            ClaimsPrincipal user, ILoggerFactory loggerFactory, CancellationToken ct) =>
        {
            if (id <= 0 || request?.ExistingExpenseId is <= 0 ||
                request is { ExistingExpenseId: not null, SeparatePurchase: true } ||
                request?.Date == DateOnly.MinValue)
                return Results.BadRequest(new { message = "Ödeme bilgilerini kontrol edin." });
            if (!UserIdHelper.TryGetUserId(user, out var userId))
                return Results.Unauthorized();

            try
            {
                await using var db = new NpgsqlConnection(configuration.GetConnectionString("DefaultConnection"));
                await db.OpenAsync(ct);
                await using var tx = await db.BeginTransactionAsync(ct);
                var service = new PaymentService(db, tx, userId);
                var plans = await service.LockAsync([id], ct);
                if (!plans.TryGetValue(id, out var plan))
                    return Results.NotFound(new { message = "Gelecek ödeme bulunamadı" });
                if (plan.Paid)
                    return Results.BadRequest(new { message = "Bu ödeme zaten yapılmış." });

                var date = request?.Date ?? DateOnly.FromDateTime(
                    TimeZoneInfo.ConvertTimeBySystemTimeZoneId(DateTime.UtcNow, "Europe/Istanbul"));
                var purchase = new PaymentService.Purchase(date, plan.Amount, plan.CategoryId,
                    plan.MethodId, $"Planlı ödeme #{id}", request?.ExistingExpenseId, request?.SeparatePurchase ?? false,
                    new PaymentSource(request?.AccountId, request?.CardId, request?.InstallmentCount));
                var expenseId = await service.RecordAsync(plan, purchase, fromDocument: false, ct);
                if (expenseId == null)
                    return Results.Conflict(new
                    {
                        message = "Ödeme ve gider bilgilerini kontrol edin. Aynı gün ve tutarda bir gider varsa mevcut gideri seçin veya ayrı bir harcama olduğunu belirtin."
                    });

                await tx.CommitAsync(ct);
                return Results.Ok(new { message = "Ödeme kaydedildi.", expenseId, date });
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
