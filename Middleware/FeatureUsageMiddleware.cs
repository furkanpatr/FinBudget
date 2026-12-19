using FinBudget.Api.Services;

namespace FinBudget.Api.Middleware;

internal sealed class FeatureUsageMiddleware(RequestDelegate next)
{
    internal static readonly object Replay = new();

    internal static bool Allowed(HttpRequest request) =>
        request.Headers["DNT"] != "1" && request.Headers["Sec-GPC"] != "1" &&
        request.Headers["X-FinBudget-Usage"] != "off";

    public async Task InvokeAsync(HttpContext context, FeatureUsage counters)
    {
        await next(context);
        if (!counters.Enabled || context.Response.StatusCode is not (>= 200 and < 300) ||
            context.Items.ContainsKey(Replay) || !Allowed(context.Request)) return;

        // Only literal endpoint templates. Never inspect route values, query strings, bodies or claims.
        var route = (context.GetEndpoint() as RouteEndpoint)?.RoutePattern.RawText;
        var feature = (context.Request.Method, route) switch
        {
            ("POST", "/api/incomes") => "income_add",
            ("PUT", "/api/incomes/{id}") => "income_edit",
            ("DELETE", "/api/incomes/{id}") => "income_remove",
            ("POST", "/api/expenses") => "expense_add",
            ("PUT", "/api/expenses/{id}") => "expense_edit",
            ("DELETE", "/api/expenses/{id}") => "expense_remove",
            ("POST", "/api/future-payments") => "plan_add",
            ("PUT", "/api/future-payments/{id}") => "plan_edit",
            ("DELETE", "/api/future-payments/{id}") => "plan_remove",
            ("PATCH", "/api/future-payments/{id:int}/pay") => "plan_pay",
            ("PATCH", "/api/future-payments/{id:int}/postpone") => "plan_postpone",
            ("PATCH", "/api/future-payments/{id:int}/undo-postpone/{historyId:int}") => "plan_undo",
            ("POST", "/api/recurring-payments") => "recurring_add",
            ("PUT", "/api/recurring-payments/{id:int}") => "recurring_edit",
            ("DELETE", "/api/recurring-payments/{id:int}") => "recurring_remove",
            ("PATCH", "/api/recurring-payments/{id:int}/status") => "recurring_toggle",
            ("POST", "/api/budget-limits") => "budget_add",
            ("PUT", "/api/budget-limits/{id}") => "budget_edit",
            ("DELETE", "/api/budget-limits/{id}") => "budget_remove",
            ("PUT", "/api/savings-goals/{period}") => "savings_save",
            ("DELETE", "/api/savings-goals/{period}") => "savings_remove",
            ("POST", "/api/expense-imports/preview") => "import_preview",
            ("POST", "/api/expense-imports/confirm") => "import_confirm",
            ("POST", "/api/accounts" or "/api/accounts/") => "account_add",
            ("POST", "/api/cards" or "/api/cards/") => "card_add",
            ("POST", "/api/account/export") => "export_data",
            _ => null
        };
        if (feature != null) counters.Count(feature);
    }
}
