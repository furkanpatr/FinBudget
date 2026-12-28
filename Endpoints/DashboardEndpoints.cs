using System.Security.Claims;
using FinBudget.Api.Helpers;
using FinBudget.Api.Services;
using Npgsql;

namespace FinBudget.Api.Endpoints;

public static class DashboardEndpoints
{
    public static void MapDashboardEndpoints(this WebApplication app)
    {
        app.MapGet("/api/dashboard/transactions", async (DateOnly month, string kind, ClaimsPrincipal user,
            IConfiguration config, HttpResponse response, CancellationToken ct) =>
        {
            if (!UserIdHelper.TryGetUserId(user, out var uid)) return Results.Unauthorized();
            if (month.Day != 1 || month.Year is < 2 or > 9998 || kind is not ("income" or "expense"))
                return Results.BadRequest();
            response.Headers.CacheControl = "no-store";
            var query = kind == "income" ? """
                SELECT i.id, i.date, i.date AS "displayDate", i.amount, i.amount AS "monthlyAmount",
                       i.description, i.income_category_id AS "incomeCategoryId",
                       i.account_id AS "accountId", a.name AS "accountName"
                FROM incomes i LEFT JOIN accounts a ON a.id=i.account_id AND a.user_id=@userId
                WHERE i.user_id=@userId AND i.date>=@month AND i.date<@until
                """ : Installments.Schedule + """
                SELECT e.id, e.date, s.date AS "displayDate", e.amount, s.amount AS "monthlyAmount",
                       e.description, e.place, e.category_id AS "categoryId", e.payment_method_id AS "paymentMethodId",
                       s.installment_number AS "installmentNumber", s.installment_count AS "installmentCount",
                       e.account_id AS "accountId", a.name AS "accountName", e.card_id AS "cardId", c.name AS "cardName",
                       p.future_payment_id AS "futurePaymentId"
                FROM spending s JOIN expenses e ON e.id=s.id AND e.user_id=@userId
                LEFT JOIN accounts a ON a.id=e.account_id AND a.user_id=@userId
                LEFT JOIN cards c ON c.id=e.card_id AND c.user_id=@userId
                LEFT JOIN payment_expenses p ON p.expense_id=e.id
                WHERE s.date>=@month AND s.date<@until
                """;
            await using var db = new NpgsqlConnection(config.GetConnectionString("DefaultConnection"));
            await db.OpenAsync(ct);
            await using var cmd = new NpgsqlCommand($"""
                SELECT coalesce(json_agg(t ORDER BY t."displayDate" DESC,t.id DESC),'[]')::text FROM ({query}) t
                """, db);
            cmd.Parameters.AddWithValue("userId", uid);
            cmd.Parameters.AddWithValue("month", month);
            cmd.Parameters.AddWithValue("until", month.AddMonths(1));
            return Results.Content((string)(await cmd.ExecuteScalarAsync(ct))!, "application/json");
        }).RequireAuthorization();

        app.MapGet("/api/dashboard", async (DateOnly month, bool? includeTrend, ClaimsPrincipal user, IConfiguration config,
            HttpResponse response, CancellationToken ct) =>
        {
            if (!UserIdHelper.TryGetUserId(user, out var uid)) return Results.Unauthorized();
            if (month.Day != 1 || month.Year is < 2 or > 9998) return Results.BadRequest();
            response.Headers.CacheControl = "no-store";
            await using var db = new NpgsqlConnection(config.GetConnectionString("DefaultConnection"));
            await db.OpenAsync(ct);
            await using var cmd = new NpgsqlCommand(Installments.Schedule + """
                , months AS (
                    SELECT (@month - make_interval(months => n))::date AS start FROM generate_series(0,5) n
                ), totals AS (
                    SELECT date_trunc('month', date::timestamp)::date AS start, sum(amount) AS expense
                    FROM spending WHERE date >= @since AND date < @until GROUP BY 1
                ), current_spending AS (
                    SELECT * FROM spending WHERE date >= @month AND date < @until
                ), clock AS (
                    SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Istanbul')::date AS today
                )
                SELECT json_build_object(
                    'today', today,
                    'savingsGoal',(SELECT amount FROM savings_goals WHERE user_id=@userId AND period=@month),
                    'incomeCategories', (SELECT json_agg(json_build_object('id',id,'name',name) ORDER BY id) FROM income_categories),
                    'expenseCategories', (SELECT json_agg(json_build_object('id',id,'name',name) ORDER BY id) FROM categories),
                    'paymentMethods', (SELECT json_agg(json_build_object('id',id,'name',name) ORDER BY id) FROM payment_methods),
                    'income', (SELECT coalesce(sum(amount),0) FROM incomes
                        WHERE user_id=@userId AND date >= @month AND date < @until),
                    'previousMonth', (SELECT json_build_object(
                        'income', (SELECT coalesce(sum(amount),0) FROM incomes
                            WHERE user_id=@userId AND date >= @previous AND date < @month),
                        'expense', coalesce(sum(amount),0),
                        'installments', coalesce(sum(amount) FILTER (WHERE installment_count>1),0))
                        FROM spending WHERE date >= @previous AND date < @month),
                    'trend', CASE WHEN @includeTrend THEN (SELECT json_agg(json_build_object('month',start,'amount',coalesce(expense,0),
                        'savingsGoal',(SELECT g.amount FROM savings_goals g WHERE g.user_id=@userId AND g.period=start),
                        'income',(SELECT coalesce(sum(i.amount),0) FROM incomes i WHERE i.user_id=@userId
                            AND i.date>=start AND i.date<(start+interval '1 month')::date))
                        ORDER BY start) FROM months LEFT JOIN totals USING(start)) ELSE '[]'::json END,
                    'categories', (SELECT json_agg(g ORDER BY amount DESC,name) FROM (
                        SELECT c.name, sum(s.amount) amount FROM current_spending s
                        JOIN categories c ON c.id=s.category_id GROUP BY c.name
                    ) g),
                    'installments', (SELECT json_agg(json_build_object('place',s.place,'card',c.name,
                        'number',s.installment_number,'count',s.installment_count,'amount',s.amount,
                        'remaining',s.installment_count-s.installment_number) ORDER BY s.date,s.id)
                        FROM current_spending s LEFT JOIN cards c ON c.id=s.card_id AND c.user_id=@userId
                        WHERE s.installment_count>1),
                    'payments', (SELECT json_agg(json_build_object('date',p.planned_date,'category',c.name,
                        'amount',p.amount) ORDER BY p.planned_date,p.id)
                        FROM future_payments p LEFT JOIN categories c ON c.id=p.category_id
                        WHERE p.user_id=@userId AND p.status='pending' AND p.planned_date < today+30)
                )::text FROM clock
                """, db);
            cmd.Parameters.AddWithValue("userId", uid);
            cmd.Parameters.AddWithValue("month", month);
            cmd.Parameters.AddWithValue("includeTrend", includeTrend ?? true);
            cmd.Parameters.AddWithValue("previous", month.AddMonths(-1));
            cmd.Parameters.AddWithValue("since", month.AddMonths(-5));
            cmd.Parameters.AddWithValue("until", month.AddMonths(1));
            return Results.Content((string)(await cmd.ExecuteScalarAsync(ct))!, "application/json");
        }).RequireAuthorization();
    }
}
