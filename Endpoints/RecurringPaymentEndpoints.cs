using Npgsql;
using FinBudget.Api.Models;
using System.Security.Claims;
using FinBudget.Api.Helpers;

namespace FinBudget.Api.Endpoints;

public static class RecurringPaymentEndpoints
{
    public static void MapRecurringPaymentEndpoints(this WebApplication app)
    {
        app.MapGet("/api/recurring-payments", async (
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
                await using var connection = new NpgsqlConnection(
                    configuration.GetConnectionString("DefaultConnection"));

                await connection.OpenAsync();

                var sql = """
                    SELECT
                        id,
                        category_id,
                        payment_method_id,
                        name,
                        amount,
                        frequency,
                        next_due_date,
                        importance_level,
                        is_active,
                        description, automatic
                    FROM recurring_payments
                    WHERE user_id = @userId
                    ORDER BY id;
                    """;

                await using var command = new NpgsqlCommand(sql, connection);

                command.Parameters.AddWithValue("userId", userId);

                await using var reader = await command.ExecuteReaderAsync();

                var recurringPayments = new List<RecurringPaymentResponse>();

                while (await reader.ReadAsync())
                {
                    recurringPayments.Add(new RecurringPaymentResponse(
                        reader.GetInt32(0),
                        reader.GetInt32(1),
                        reader.GetInt32(2),
                        reader.GetString(3),
                        reader.GetDecimal(4),
                        reader.GetString(5),
                        reader.GetFieldValue<DateOnly>(6),
                        reader.GetString(7),
                        reader.GetBoolean(8),
                        reader.IsDBNull(9) ? null : reader.GetString(9), reader.GetBoolean(10)
                    ));
                }

                return Results.Ok(recurringPayments);
            }
            catch (Exception ex)
            {
                var logger = loggerFactory.CreateLogger(nameof(RecurringPaymentEndpoints));

                logger.LogError(
                    "Recurring payment listing failed. ExceptionType: {ExceptionType}",
                    ex.GetType().Name
                );

                return Results.Problem(
                    "Recurring payments alınırken bir hata oluştu.");
            }
        })
        .RequireAuthorization();

        app.MapPost("/api/recurring-payments", async (
            RecurringPaymentRequest recurringPayment,
            HttpRequest httpRequest,
            IConfiguration configuration,
            ClaimsPrincipal user,
            ILoggerFactory loggerFactory) =>
        {

            if (!UserIdHelper.TryGetUserId(user, out var userId))
            {
                return Results.Unauthorized();
            }

            if (recurringPayment.CategoryId <= 0 ||
                recurringPayment.PaymentMethodId <= 0 ||
                !Money.IsValid(recurringPayment.Amount))
            {
                return Results.BadRequest(new
                {
                    message = Money.ValidationMessage
                });
            }

            if (string.IsNullOrWhiteSpace(recurringPayment.Name))
            {
                return Results.BadRequest(new
                {
                    message = "Ödeme adı boş olamaz"
                });
            }

            if (!FinancialDate.Valid(recurringPayment.NextDueDate)) return FinancialDate.Invalid();

            if (recurringPayment.Automatic && recurringPayment.Frequency != "monthly")
                return Results.BadRequest(new { message = "Otomatik abonelikler aylık olmalıdır." });

            if (recurringPayment.Frequency is not ("weekly" or "monthly" or "yearly"))
            {
                return Results.BadRequest(new
                {
                    message = "Frequency weekly, monthly veya yearly olmalıdır"
                });
            }

            if (recurringPayment.ImportanceLevel is not ("low" or "medium" or "high"))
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

                await using var tx = await connection.BeginTransactionAsync(System.Data.IsolationLevel.ReadCommitted);
                var creation = new CreateRequest(userId, "/api/recurring-payments", "Tekrarlayan ödeme başarıyla oluşturuldu");
                if (await creation.CheckAsync(httpRequest, recurringPayment, tx) is { } prior) return prior;
                // A retry after midnight can still replay yesterday's successful request.
                if (recurringPayment.Automatic && recurringPayment.NextDueDate < DateOnly.FromDateTime(
                    TimeZoneInfo.ConvertTimeBySystemTimeZoneId(DateTime.UtcNow, "Europe/Istanbul")))
                    return Results.BadRequest(new { message = "Abonelik için bugün veya sonraki bir tarih seç." });

                var sql = """
                    INSERT INTO recurring_payments
                        (user_id, category_id, payment_method_id, name, amount,
                        frequency, next_due_date, schedule_day, importance_level, description, automatic)
                    VALUES
                        (@userId, @categoryId, @paymentMethodId, @name, @amount,
                        @frequency, @nextDueDate, @scheduleDay, @importanceLevel, @description, @automatic)
                    RETURNING id;
                    """;

                await using var command =
                    new NpgsqlCommand(sql, connection, tx);

                command.Parameters.AddWithValue("userId", userId);
                command.Parameters.AddWithValue("categoryId", recurringPayment.CategoryId);
                command.Parameters.AddWithValue("paymentMethodId", recurringPayment.PaymentMethodId);
                command.Parameters.AddWithValue("name", recurringPayment.Name);
                command.Parameters.AddWithValue("amount", recurringPayment.Amount);
                command.Parameters.AddWithValue("frequency", recurringPayment.Frequency);
                command.Parameters.AddWithValue("automatic", recurringPayment.Automatic);
                command.Parameters.AddWithValue("nextDueDate", recurringPayment.NextDueDate);
                command.Parameters.AddWithValue("scheduleDay", (short)recurringPayment.NextDueDate.Day);
                command.Parameters.AddWithValue("importanceLevel", recurringPayment.ImportanceLevel);
                command.Parameters.AddWithValue("description", (object?)recurringPayment.Description ?? DBNull.Value);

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
                var logger = loggerFactory.CreateLogger(nameof(RecurringPaymentEndpoints));

                logger.LogError(
                    "Recurring payment creation failed. ExceptionType: {ExceptionType}",
                    ex.GetType().Name
                );

                return Results.Problem(
                    "Tekrarlayan ödeme oluşturulurken beklenmeyen bir hata oluştu."
                );
            }
        })
        .RequireAuthorization();

        app.MapPut("/api/recurring-payments/{id:int}", async (
            int id,
            RecurringPaymentRequest recurringPayment,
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

            if (recurringPayment.CategoryId <= 0 ||
                recurringPayment.PaymentMethodId <= 0 ||
                !Money.IsValid(recurringPayment.Amount))
            {
                return Results.BadRequest(new
                {
                    message = Money.ValidationMessage
                });
            }

            if (string.IsNullOrWhiteSpace(recurringPayment.Name))
            {
                return Results.BadRequest(new
                {
                    message = "Ödeme adı boş olamaz"
                });
            }

            if (!FinancialDate.Valid(recurringPayment.NextDueDate)) return FinancialDate.Invalid();
            if (recurringPayment.Automatic && recurringPayment.NextDueDate < DateOnly.FromDateTime(
                TimeZoneInfo.ConvertTimeBySystemTimeZoneId(DateTime.UtcNow, "Europe/Istanbul")))
                return Results.BadRequest(new { message = "Abonelik için bugün veya sonraki bir tarih seç." });

            if (recurringPayment.Automatic && recurringPayment.Frequency != "monthly")
                return Results.BadRequest(new { message = "Otomatik abonelikler aylık olmalıdır." });

            if (recurringPayment.Frequency is not ("weekly" or "monthly" or "yearly"))
            {
                return Results.BadRequest(new
                {
                    message = "Frequency weekly, monthly veya yearly olmalıdır"
                });
            }

            if (recurringPayment.ImportanceLevel is not ("low" or "medium" or "high"))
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
                    UPDATE recurring_payments
                    SET
                        category_id = @categoryId,
                        payment_method_id = @paymentMethodId,
                        name = @name,
                        amount = @amount,
                        frequency = @frequency,
                        next_due_date = @nextDueDate,
                        schedule_day = CASE WHEN next_due_date = @nextDueDate AND frequency = @frequency THEN schedule_day ELSE @scheduleDay END,
                        importance_level = @importanceLevel,
                        description = @description, automatic = @automatic
                    WHERE id = @id
                    AND user_id = @userId;
                    """;

                await using var command =
                    new NpgsqlCommand(sql, connection);

                command.Parameters.AddWithValue("id", id);
                command.Parameters.AddWithValue("userId", userId);
                command.Parameters.AddWithValue("categoryId", recurringPayment.CategoryId);
                command.Parameters.AddWithValue("paymentMethodId", recurringPayment.PaymentMethodId);
                command.Parameters.AddWithValue("name", recurringPayment.Name);
                command.Parameters.AddWithValue("amount", recurringPayment.Amount);
                command.Parameters.AddWithValue("frequency", recurringPayment.Frequency);
                command.Parameters.AddWithValue("automatic", recurringPayment.Automatic);
                command.Parameters.AddWithValue("nextDueDate", recurringPayment.NextDueDate);
                command.Parameters.AddWithValue(
                    "scheduleDay", (short)recurringPayment.NextDueDate.Day);

                command.Parameters.AddWithValue("importanceLevel", recurringPayment.ImportanceLevel);
                command.Parameters.AddWithValue(
                    "description",
                    (object?)recurringPayment.Description ?? DBNull.Value);

                var affectedRows = await command.ExecuteNonQueryAsync();

                if (affectedRows == 0)
                {
                    return Results.NotFound(new
                    {
                        message = "Tekrarlayan ödeme bulunamadı"
                    });
                }

                return Results.Ok(new
                {
                    message = "Tekrarlayan ödeme başarıyla güncellendi"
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
                var logger = loggerFactory.CreateLogger(nameof(RecurringPaymentEndpoints));

                logger.LogError(
                    "Recurring payment update failed. ExceptionType: {ExceptionType}",
                    ex.GetType().Name
                );

                return Results.Problem(
                    "Tekrarlayan ödeme güncellenirken beklenmeyen bir hata oluştu."
                );
            }
        })
        .RequireAuthorization();

        app.MapDelete("/api/recurring-payments/{id:int}", async (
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

                var sql = """
                    DELETE FROM recurring_payments
                    WHERE id = @id
                    AND user_id = @userId;
                    """;

                await using var command =
                    new NpgsqlCommand(sql, connection);

                command.Parameters.AddWithValue("id", id);
                command.Parameters.AddWithValue("userId", userId);

                var affectedRows = await command.ExecuteNonQueryAsync();

                if (affectedRows == 0)
                {
                    return Results.NotFound(new
                    {
                        message = "Tekrarlayan ödeme bulunamadı"
                    });
                }

                return Results.Ok(new
                {
                    message = "Tekrarlayan ödeme başarıyla silindi"
                });
            }
            catch (Exception ex)
            {
                var logger = loggerFactory.CreateLogger(nameof(RecurringPaymentEndpoints));

                logger.LogError(
                    "Recurring payment deletion failed. ExceptionType: {ExceptionType}",
                    ex.GetType().Name
                );

                return Results.Problem(
                    "Tekrarlayan ödeme silinirken beklenmeyen bir hata oluştu."
                );
            }
        })
        .RequireAuthorization();

        app.MapPatch("/api/recurring-payments/{id:int}/status", async (
            int id,
            RecurringPaymentStatusRequest request,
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

                var sql = """
                    UPDATE recurring_payments
                    SET is_active = @isActive,
                        next_due_date = CASE WHEN @isActive AND automatic AND next_due_date < (now() AT TIME ZONE 'Europe/Istanbul')::date
                            THEN (SELECT min(d::date) FROM generate_series(
                                date_trunc('month', now() AT TIME ZONE 'Europe/Istanbul'),
                                date_trunc('month', now() AT TIME ZONE 'Europe/Istanbul') + interval '2 months' - interval '1 day',
                                interval '1 day') d
                                WHERE d::date >= (now() AT TIME ZONE 'Europe/Istanbul')::date
                                AND (extract(day FROM d) = schedule_day OR
                                    (extract(day FROM d) < schedule_day AND extract(day FROM d + interval '1 day') = 1)))
                            ELSE next_due_date END
                    WHERE id = @id
                    AND user_id = @userId;
                    """;

                await using var command =
                    new NpgsqlCommand(sql, connection);

                command.Parameters.AddWithValue("isActive", request.IsActive);
                command.Parameters.AddWithValue("id", id);
                command.Parameters.AddWithValue("userId", userId);

                var affectedRows = await command.ExecuteNonQueryAsync();

                if (affectedRows == 0)
                {
                    return Results.NotFound(new
                    {
                        message = "Tekrarlayan ödeme bulunamadı"
                    });
                }

                return Results.Ok(new
                {
                    message = "Tekrarlayan ödeme durumu başarıyla güncellendi"
                });
            }
            catch (Exception ex)
            {
                var logger = loggerFactory.CreateLogger(nameof(RecurringPaymentEndpoints));

                logger.LogError(
                    "Recurring payment status update failed. ExceptionType: {ExceptionType}",
                    ex.GetType().Name
                );

                return Results.Problem(
                    "Tekrarlayan ödeme durumu güncellenirken beklenmeyen bir hata oluştu."
                );
            }
        })
        .RequireAuthorization();

        app.MapPost("/api/recurring-payments/process-due", async (
            bool? automaticOnly,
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
                var createdCount = await ProcessDue(configuration, userId, automaticOnly == true);
                return Results.Ok(new
                {
                    createdCount = createdCount,
                    message = "Vadesi gelen tekrarlayan ödemeler başarıyla işlendi"
                });
            }
            catch (Exception ex)
            {
                var logger = loggerFactory.CreateLogger(nameof(RecurringPaymentEndpoints));

                logger.LogError(
                    "Due recurring payment processing failed. ExceptionType: {ExceptionType}",
                    ex.GetType().Name
                );

                return Results.Problem(
                    "Vadesi gelen tekrarlayan ödemeler işlenirken bir hata oluştu."
                );
            }
        })
        .RequireAuthorization();
    }

    internal static async Task<int> ProcessDue(IConfiguration configuration, int? userId, bool automaticOnly)
    {
        if (userId is null && !automaticOnly) throw new InvalidOperationException();
        var connectionString =
            configuration.GetConnectionString("DefaultConnection");

        await using var connection =
            new NpgsqlConnection(connectionString);

        await connection.OpenAsync();

        await using var transaction =
            await connection.BeginTransactionAsync();

        var selectDueSql = """
            SELECT
                id,
                category_id,
                amount,
                next_due_date,
                importance_level,
                payment_method_id,
                frequency,
                schedule_day, user_id
            FROM recurring_payments
            WHERE (@userId IS NULL OR user_id = @userId) AND (NOT @automaticOnly OR automatic)
            AND is_active = TRUE
            AND next_due_date <= (now() AT TIME ZONE 'Europe/Istanbul')::date
            ORDER BY next_due_date, id
            LIMIT CASE WHEN @automaticOnly THEN 200 END FOR UPDATE;
            """;

        var duePayments = new List<(
            int Id,
            int CategoryId,
            decimal Amount,
            DateOnly NextDueDate,
            string ImportanceLevel,
            int PaymentMethodId,
            string Frequency,
            short ScheduleDay, int OwnerId
        )>();

        await using (var selectCommand =
            new NpgsqlCommand(selectDueSql, connection, transaction))
        {
            selectCommand.Parameters.AddWithValue("userId", NpgsqlTypes.NpgsqlDbType.Integer, (object?)userId ?? DBNull.Value);
            selectCommand.Parameters.AddWithValue("automaticOnly", automaticOnly);

            await using var reader =
                await selectCommand.ExecuteReaderAsync();

            while (await reader.ReadAsync())
            {
                duePayments.Add((
                    reader.GetInt32(0),
                    reader.GetInt32(1),
                    reader.GetDecimal(2),
                    reader.GetFieldValue<DateOnly>(3),
                    reader.GetString(4),
                    reader.GetInt32(5),
                    reader.GetString(6),
                    reader.GetInt16(7), reader.GetInt32(8)
                ));
            }
        }

        var createdCount = 0;

        foreach (var payment in duePayments)
        {
            var insertSql = """
                INSERT INTO future_payments
                    (user_id, category_id, amount, planned_date, original_due_date,
                    importance_level, payment_method_id, recurring_payment_id)
                VALUES
                    (@userId, @categoryId, @amount, @plannedDate, @originalDueDate,
                    @importanceLevel, @paymentMethodId, @recurringPaymentId)
                ON CONFLICT (recurring_payment_id, original_due_date)
                WHERE recurring_payment_id IS NOT NULL
                DO NOTHING;
                """;

            await using var insertCommand =
                new NpgsqlCommand(insertSql, connection, transaction);

            insertCommand.Parameters.AddWithValue("userId", payment.OwnerId);
            insertCommand.Parameters.AddWithValue("categoryId", payment.CategoryId);
            insertCommand.Parameters.AddWithValue("amount", payment.Amount);
            insertCommand.Parameters.AddWithValue("plannedDate", payment.NextDueDate);
            insertCommand.Parameters.AddWithValue("importanceLevel", payment.ImportanceLevel);
            insertCommand.Parameters.AddWithValue("paymentMethodId", payment.PaymentMethodId);
            insertCommand.Parameters.AddWithValue("recurringPaymentId", payment.Id);
            insertCommand.Parameters.AddWithValue("originalDueDate", payment.NextDueDate);

            var insertedRows = await insertCommand.ExecuteNonQueryAsync();

            if (insertedRows > 0)
            {
                createdCount++;
            }


            var nextMonth = payment.NextDueDate.AddMonths(1);

            var newNextDueDate = payment.Frequency switch
            {
                "weekly" => payment.NextDueDate.AddDays(7),
                "monthly" => new DateOnly(
                nextMonth.Year,
                nextMonth.Month,
                Math.Min(
                payment.ScheduleDay,
                DateTime.DaysInMonth(nextMonth.Year, nextMonth.Month))),
                "yearly" => new DateOnly(
                payment.NextDueDate.Year + 1,
                payment.NextDueDate.Month,
                Math.Min(
                payment.ScheduleDay,
                DateTime.DaysInMonth(
                payment.NextDueDate.Year + 1,
                payment.NextDueDate.Month))),
                _ => throw new InvalidOperationException("Geçersiz frequency")
            };


            var updateSql = """
                UPDATE recurring_payments
                SET next_due_date = @newNextDueDate
                WHERE id = @id
                AND user_id = @userId;
                """;

            await using var updateCommand =
                new NpgsqlCommand(updateSql, connection, transaction);

            updateCommand.Parameters.AddWithValue("newNextDueDate", newNextDueDate);
            updateCommand.Parameters.AddWithValue("id", payment.Id);
            updateCommand.Parameters.AddWithValue("userId", payment.OwnerId);

            await updateCommand.ExecuteNonQueryAsync();
        }
        await transaction.CommitAsync();

        return createdCount;
    }
}
