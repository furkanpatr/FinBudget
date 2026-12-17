using FinBudget.Api.Services;
using Npgsql;
using System.Security.Claims;
using FinBudget.Api.Models;
using FinBudget.Api.Helpers;

namespace FinBudget.Api.Endpoints;

public static class ReportEndpoints
{
    public static void MapReportEndpoints(this WebApplication app)
    {
        app.MapGet("/api/reports/summary", async (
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

                var sql = Installments.Schedule + """
                    SELECT
                        COALESCE(SUM(amount), 0),
                        COUNT(*),
                        COALESCE(AVG(amount), 0),
                        COALESCE(MAX(amount), 0),
                        COALESCE(MIN(amount), 0)
                    FROM spending AS expenses
                    WHERE user_id = @userId
                      AND (installment_count=1 OR date < date_trunc('month', CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Istanbul') + INTERVAL '1 month');
                    """;

                await using var command =
                    new NpgsqlCommand(sql, connection);

                command.Parameters.AddWithValue("userId", userId);

                decimal totalExpense;
                long expenseCount;
                decimal averageExpense;
                decimal highestExpense;
                decimal lowestExpense;

                await using (var reader = await command.ExecuteReaderAsync())
                {
                    await reader.ReadAsync();

                    totalExpense = reader.GetDecimal(0);
                    expenseCount = reader.GetInt64(1);
                    averageExpense = reader.GetDecimal(2);
                    highestExpense = reader.GetDecimal(3);
                    lowestExpense = reader.GetDecimal(4);
                }

                var futurePaymentsSql = """
                    SELECT
                        COALESCE(SUM(amount), 0),
                        COALESCE(
                            SUM(amount) FILTER (WHERE importance_level = 'high'),
                            0
                        )
                    FROM future_payments
                    WHERE user_id = @userId
                        AND status = 'pending';
                    """;

                await using var futurePaymentsCommand =
                    new NpgsqlCommand(futurePaymentsSql, connection);

                futurePaymentsCommand.Parameters.AddWithValue("userId", userId);

                await using var futurePaymentsReader =
                    await futurePaymentsCommand.ExecuteReaderAsync();

                await futurePaymentsReader.ReadAsync();

                var upcomingPaymentsTotal =
                    futurePaymentsReader.GetDecimal(0);

                var highImportanceUpcomingTotal =
                    futurePaymentsReader.GetDecimal(1);

                return Results.Ok(new
                {
                    totalExpense,
                    expenseCount,
                    averageExpense,
                    highestExpense,
                    lowestExpense,
                    upcomingPaymentsTotal,
                    highImportanceUpcomingTotal
                });

            }
            catch (Exception ex)
            {
                var logger = loggerFactory.CreateLogger(nameof(ReportEndpoints));

                logger.LogError(
                    "Summary report generation failed. ExceptionType: {ExceptionType}",
                    ex.GetType().Name
                );

                return Results.Problem(
                    "Rapor oluşturulurken beklenmeyen bir hata oluştu."
                );
            }
        })
        .RequireAuthorization();

        app.MapGet("/api/reports/categories", async (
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

                var sql = Installments.Schedule + """
                    SELECT
                        categories.name,
                        COALESCE(SUM(expenses.amount), 0),
                        COUNT(expenses.id),
                        COALESCE(AVG(expenses.amount), 0)
                    FROM spending AS expenses
                    JOIN categories
                        ON expenses.category_id = categories.id
                    WHERE expenses.user_id = @userId
                      AND (installment_count=1 OR date < date_trunc('month', CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Istanbul') + INTERVAL '1 month')
                    GROUP BY categories.name
                    ORDER BY SUM(expenses.amount) DESC;
                    """;

                await using var command =
                    new NpgsqlCommand(sql, connection);

                command.Parameters.AddWithValue("userId", userId);

                await using var reader =
                    await command.ExecuteReaderAsync();

                var categories = new List<object>();

                while (await reader.ReadAsync())
                {
                    categories.Add(new
                    {
                        categoryName = reader.GetString(0),
                        totalExpense = reader.GetDecimal(1),
                        expenseCount = reader.GetInt64(2),
                        averageExpense = reader.GetDecimal(3)
                    });
                }

                return Results.Ok(categories);
            }
            catch (Exception ex)
            {
                var logger = loggerFactory.CreateLogger(nameof(ReportEndpoints));

                logger.LogError(
                    "Category report generation failed. ExceptionType: {ExceptionType}",
                    ex.GetType().Name
                );

                return Results.Problem(
                    "Kategori raporu oluşturulurken beklenmeyen bir hata oluştu."
                );
            }
        })
        .RequireAuthorization();

        app.MapGet("/api/reports/monthly", async (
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

                var sql = Installments.Schedule + """
                    SELECT
                        COALESCE(
                            SUM(amount) FILTER (
                                WHERE date >= DATE_TRUNC('month', CURRENT_DATE)
                                    AND date < DATE_TRUNC('month', CURRENT_DATE) + INTERVAL '1 month'
                            ),
                            0
                        ),
                        COALESCE(
                            SUM(amount) FILTER (
                                WHERE date >= DATE_TRUNC('month', CURRENT_DATE) - INTERVAL '1 month'
                                    AND date < DATE_TRUNC('month', CURRENT_DATE)
                            ),
                            0
                        )
                    FROM spending AS expenses
                    WHERE user_id = @userId;
                    """;

                await using var command =
                    new NpgsqlCommand(sql, connection);

                command.Parameters.AddWithValue("userId", userId);

                await using var reader =
                    await command.ExecuteReaderAsync();

                await reader.ReadAsync();

                var currentMonthTotal =
                    reader.GetDecimal(0);

                var previousMonthTotal =
                    reader.GetDecimal(1);

                var difference =
                    currentMonthTotal - previousMonthTotal;

                decimal percentageChange = 0;

                if (previousMonthTotal > 0)
                {
                    percentageChange =
                        (difference / previousMonthTotal) * 100;
                }

                return Results.Ok(new
                {
                    currentMonthTotal,
                    previousMonthTotal,
                    difference,
                    percentageChange
                });
            }
            catch (Exception ex)
            {
                var logger = loggerFactory.CreateLogger(nameof(ReportEndpoints));

                logger.LogError(
                    "Monthly report generation failed. ExceptionType: {ExceptionType}",
                    ex.GetType().Name
                );

                return Results.Problem(
                    "Aylık rapor oluşturulurken beklenmeyen bir hata oluştu."
                );
            }
        })
        .RequireAuthorization();

        app.MapGet("/api/reports/future-payments/status", async (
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
                        status,
                        COUNT(*),
                        COALESCE(SUM(amount), 0)
                    FROM future_payments
                    WHERE user_id = @userId
                    GROUP BY status
                    ORDER BY status;
                    """;

                await using var command =
                    new NpgsqlCommand(sql, connection);

                command.Parameters.AddWithValue("userId", userId);

                await using var reader =
                    await command.ExecuteReaderAsync();

                var statuses = new List<object>();

                while (await reader.ReadAsync())
                {
                    statuses.Add(new
                    {
                        status = reader.GetString(0),
                        paymentCount = reader.GetInt64(1),
                        totalAmount = reader.GetDecimal(2)
                    });
                }

                return Results.Ok(statuses);
            }
            catch (Exception ex)
            {
                var logger = loggerFactory.CreateLogger(nameof(ReportEndpoints));

                logger.LogError(
                    "Future payment status report generation failed. ExceptionType: {ExceptionType}",
                    ex.GetType().Name
                );

                return Results.Problem(
                    "Gelecek ödemeler durum raporu oluşturulurken beklenmeyen bir hata oluştu."
                );
            }
        })
        .RequireAuthorization();

        app.MapGet("/api/reports/weekly", async (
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

                var sql = Installments.Schedule + """
                    SELECT
                        COALESCE(
                            SUM(amount) FILTER (
                                WHERE date >= DATE_TRUNC('week', CURRENT_DATE)
                                    AND date < DATE_TRUNC('week', CURRENT_DATE) + INTERVAL '1 week'
                            ),
                            0
                        ),
                        COALESCE(
                            SUM(amount) FILTER (
                                WHERE date >= DATE_TRUNC('week', CURRENT_DATE) - INTERVAL '1 week'
                                    AND date < DATE_TRUNC('week', CURRENT_DATE)
                            ),
                            0
                        )
                    FROM spending AS expenses
                    WHERE user_id = @userId;
                    """;

                await using var command =
                    new NpgsqlCommand(sql, connection);

                command.Parameters.AddWithValue("userId", userId);

                await using var reader =
                    await command.ExecuteReaderAsync();

                await reader.ReadAsync();

                var currentWeekTotal =
                    reader.GetDecimal(0);

                var previousWeekTotal =
                    reader.GetDecimal(1);

                var difference =
                    currentWeekTotal - previousWeekTotal;

                decimal percentageChange = 0;

                if (previousWeekTotal > 0)
                {
                    percentageChange =
                        (difference / previousWeekTotal) * 100;
                }

                return Results.Ok(new
                {
                    currentWeekTotal,
                    previousWeekTotal,
                    difference,
                    percentageChange
                });
            }
            catch (Exception ex)
            {
                var logger = loggerFactory.CreateLogger(nameof(ReportEndpoints));

                logger.LogError(
                    "Weekly report generation failed. ExceptionType: {ExceptionType}",
                    ex.GetType().Name
                );

                return Results.Problem(
                    "Haftalık rapor oluşturulurken beklenmeyen bir hata oluştu."
                );
            }
        })
        .RequireAuthorization();

        app.MapGet("/api/reports/range", async (
            DateOnly startDate,
            DateOnly endDate,
            IConfiguration configuration,
            ClaimsPrincipal user,
            ILoggerFactory loggerFactory) =>
        {
            if (!UserIdHelper.TryGetUserId(user, out var userId))
            {
                return Results.Unauthorized();
            }

            if (startDate > endDate)
            {
                return Results.BadRequest(new
                {
                    message = "Başlangıç tarihi bitiş tarihinden büyük olamaz"
                });
            }

            try
            {
                var connectionString =
                    configuration.GetConnectionString("DefaultConnection");

                await using var connection =
                    new NpgsqlConnection(connectionString);

                await connection.OpenAsync();

                var sql = Installments.Schedule + """
                    SELECT
                        COALESCE(SUM(amount), 0),
                        COUNT(*),
                        COALESCE(AVG(amount), 0),
                        COALESCE(MAX(amount), 0),
                        COALESCE(MIN(amount), 0)
                    FROM spending AS expenses
                    WHERE user_id = @userId
                        AND date BETWEEN @startDate AND @endDate;
                    """;

                await using var command =
                    new NpgsqlCommand(sql, connection);

                command.Parameters.AddWithValue("userId", userId);
                command.Parameters.AddWithValue("startDate", startDate);
                command.Parameters.AddWithValue("endDate", endDate);

                await using var reader =
                    await command.ExecuteReaderAsync();

                await reader.ReadAsync();

                var totalExpense = reader.GetDecimal(0);
                var expenseCount = reader.GetInt64(1);
                var averageExpense = reader.GetDecimal(2);
                var highestExpense = reader.GetDecimal(3);
                var lowestExpense = reader.GetDecimal(4);

                return Results.Ok(new
                {
                    startDate,
                    endDate,
                    totalExpense,
                    expenseCount,
                    averageExpense,
                    highestExpense,
                    lowestExpense
                });
            }
            catch (Exception ex)
            {
                var logger = loggerFactory.CreateLogger(nameof(ReportEndpoints));

                logger.LogError(
                    "Date range report generation failed. ExceptionType: {ExceptionType}",
                    ex.GetType().Name
                );

                return Results.Problem(
                    "Tarih aralığı raporu oluşturulurken beklenmeyen bir hata oluştu."
                );
            }
        })
        .RequireAuthorization();

        app.MapGet("/api/reports/financial-discipline-score", async (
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

                // Geç yüklenen ekstrelerde ödeme tarihini esas al. Eski kayıtlarda geçmiş tarihi korunur.
                var historySql = """
                    SELECT h.action, h.old_planned_date, h.importance_level,
                           COALESCE(e.date, (h.created_at AT TIME ZONE 'Europe/Istanbul')::date)
                    FROM future_payment_history h
                    LEFT JOIN payment_expenses pe ON h.action='paid' AND pe.future_payment_id=h.future_payment_id
                    LEFT JOIN expenses e ON e.id=pe.expense_id AND e.user_id=h.user_id
                    WHERE h.user_id=@userId
                      AND COALESCE(e.date, (h.created_at AT TIME ZONE 'Europe/Istanbul')::date)
                          BETWEEN (CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Istanbul')::date - 89
                              AND (CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Istanbul')::date
                    ORDER BY h.created_at DESC;
                    """;

                await using var historyCommand =
                    new NpgsqlCommand(historySql, connection);

                historyCommand.Parameters.AddWithValue("userId", userId);

                var historyCount = 0;
                var onTimePayments = 0;
                var latePayments = 0;
                var postponements = 0;
                var score = 70;

                await using (var reader =
                    await historyCommand.ExecuteReaderAsync())
                {
                    while (await reader.ReadAsync())
                    {
                        historyCount++;

                        var action = reader.GetString(0);
                        var oldPlannedDate = reader.GetFieldValue<DateOnly>(1);
                        var importanceLevel = reader.GetString(2);
                        var paymentDate = reader.GetFieldValue<DateOnly>(3);

                        if (action == "postponed")
                        {
                            postponements++;

                            score -= importanceLevel switch
                            {
                                "low" => 2,
                                "medium" => 4,
                                "high" => 7,
                                _ => 0
                            };
                        }
                        else if (action == "paid")
                        {
                            if (paymentDate <= oldPlannedDate)
                            {
                                onTimePayments++;

                                score += importanceLevel switch
                                {
                                    "low" => 3,
                                    "medium" => 5,
                                    "high" => 8,
                                    _ => 0
                                };
                            }
                            else
                            {
                                latePayments++;

                                score -= importanceLevel switch
                                {
                                    "low" => 3,
                                    "medium" => 6,
                                    "high" => 10,
                                    _ => 0
                                };
                            }
                        }
                    }
                }
                var overduePayments = 0;

                var overdueSql = """
                    SELECT importance_level
                    FROM future_payments
                    WHERE user_id = @userId
                    AND status = 'pending'
                    AND planned_date < (CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Istanbul')::date;
                    """;

                await using var overdueCommand =
                    new NpgsqlCommand(overdueSql, connection);

                overdueCommand.Parameters.AddWithValue("userId", userId);

                await using (var overdueReader =
                    await overdueCommand.ExecuteReaderAsync())
                {
                    while (await overdueReader.ReadAsync())
                    {
                        overduePayments++;

                        var importanceLevel =
                            overdueReader.GetString(0);

                        score -= importanceLevel switch
                        {
                            "low" => 5,
                            "medium" => 10,
                            "high" => 15,
                            _ => 0
                        };
                    }
                }

                if (historyCount == 0 && overduePayments == 0)
                {
                    return Results.Ok(new
                    {
                        message = "Financial discipline score için yeterli veri yok"
                    });
                }

                score = Math.Clamp(score, 0, 100);

                var response = new FinancialDisciplineScoreResponse(
                    score,
                    onTimePayments,
                    latePayments,
                    postponements,
                    overduePayments
                );

                return Results.Ok(response);
            }
            catch (Exception ex)
            {
                var logger = loggerFactory.CreateLogger(nameof(ReportEndpoints));

                logger.LogError(
                    "Financial discipline score calculation failed. ExceptionType: {ExceptionType}",
                    ex.GetType().Name
                );

                return Results.Problem(
                    "Financial discipline score oluşturulurken beklenmeyen bir hata oluştu."
                );
            }
        })
        .RequireAuthorization();
    }
}
