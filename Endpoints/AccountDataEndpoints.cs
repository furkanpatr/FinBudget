using FinBudget.Api.Helpers;
using FinBudget.Api.Services;
using Microsoft.AspNetCore.Identity;
using Npgsql;

namespace FinBudget.Api.Endpoints;

public static class AccountDataEndpoints
{
    public record Confirmation(string Password, string? ConfirmationText = null);

    // A single snapshot. Never include authentication material, push URLs or document fingerprints.
    private const string ExportSql = """
        SELECT jsonb_build_object(
            'version',1,'exportedAt',CURRENT_TIMESTAMP,'currency','TRY',
            'profile',NULL,
            'accounts',ARRAY(SELECT to_jsonb(a)-'user_id' FROM accounts a WHERE user_id=u.id ORDER BY id),
            'cards',ARRAY(SELECT to_jsonb(c)-'user_id' FROM cards c WHERE user_id=u.id ORDER BY id),
            'incomes',ARRAY(SELECT to_jsonb(i)-'user_id' FROM incomes i WHERE user_id=u.id ORDER BY id),
            'expenses',ARRAY(SELECT to_jsonb(e)-'user_id' FROM expenses e WHERE user_id=u.id ORDER BY id),
            'savingsGoals',ARRAY(SELECT to_jsonb(g)-'user_id' FROM savings_goals g WHERE user_id=u.id ORDER BY period),
            'budgets',ARRAY(SELECT to_jsonb(b)-'user_id' FROM budget_limits b WHERE user_id=u.id ORDER BY id),
            'recurring',ARRAY(SELECT to_jsonb(r)-'user_id' FROM recurring_payments r WHERE user_id=u.id ORDER BY id),
            'payments',ARRAY(SELECT to_jsonb(p)-'user_id' FROM future_payments p WHERE user_id=u.id ORDER BY id),
            'history',ARRAY(SELECT to_jsonb(h)-'user_id' FROM future_payment_history h WHERE user_id=u.id ORDER BY id),
            'imports',ARRAY(SELECT to_jsonb(i)-'user_id'-'document_hash' FROM expense_imports i WHERE user_id=u.id ORDER BY id),
            'paymentExpenses',ARRAY(SELECT to_jsonb(pe) FROM payment_expenses pe
                JOIN future_payments p ON p.id=pe.future_payment_id JOIN expenses e ON e.id=pe.expense_id
                WHERE p.user_id=u.id AND e.user_id=u.id ORDER BY pe.id),
            'incomeCategories',ARRAY(SELECT to_jsonb(c) FROM income_categories c ORDER BY id),
            'expenseCategories',ARRAY(SELECT to_jsonb(c) FROM categories c ORDER BY id),
            'paymentMethods',ARRAY(SELECT to_jsonb(m) FROM payment_methods m ORDER BY id)
        )::text FROM users u WHERE id=@uid AND password_hash=@expected
        """;

    public static void MapAccountDataEndpoints(this WebApplication app)
    {
        var group = app.MapGroup("/api/account").RequireAuthorization().RequireRateLimiting("account-data");
        group.MapPost("/export", (Confirmation input, HttpContext context, IConfiguration config, PushDevices devices) =>
            Process(input,context,config,devices,false));
        group.MapPost("/delete", (Confirmation input, HttpContext context, IConfiguration config, PushDevices devices) =>
            Process(input,context,config,devices,true));
    }

    private static async Task<IResult> Process(Confirmation input, HttpContext context, IConfiguration config,
        PushDevices devices, bool delete)
    {
        context.Response.Headers.CacheControl = "no-store";
        if (!UserIdHelper.TryGetUserId(context.User,out var uid)) return Results.Unauthorized();
        if (delete && input.ConfirmationText!="SİL")
            return Results.BadRequest(new { message="Silmek için SİL yaz." });
        var ct = context.RequestAborted;
        await using var db = new NpgsqlConnection(config.GetConnectionString("DefaultConnection"));
        await db.OpenAsync(ct);
        await using var read = new NpgsqlCommand("SELECT password_hash,email,profile_data FROM users WHERE id=@uid",db);
        read.Parameters.AddWithValue("uid",uid);
        await using var row = await read.ExecuteReaderAsync(ct);
        if (string.IsNullOrEmpty(input.Password) || !await row.ReadAsync(ct) || row.GetString(0) is not string hash ||
            new PasswordHasher<object>().VerifyHashedPassword(new object(),hash,input.Password)==PasswordVerificationResult.Failed)
            return Results.BadRequest(new { message="Mevcut şifreni kontrol et." });

        var profile = delete ? null : context.RequestServices.GetRequiredService<ProfileCipher>()
            .Open(row.GetString(1),row.GetFieldValue<byte[]>(2));
        await row.CloseAsync();
        await using var tx = await db.BeginTransactionAsync(ct);
        await using var cmd = new NpgsqlCommand(delete
            ? "SELECT public.delete_finbudget_account(@uid,@expected)" : ExportSql,db,tx);
        cmd.Parameters.AddWithValue("uid",uid);
        cmd.Parameters.AddWithValue("expected",hash);
        var result = await cmd.ExecuteScalarAsync(ct);
        if (result is string json && !delete)
        {
            await tx.CommitAsync(ct);
            context.Response.Headers.ContentDisposition = "attachment; filename=finbudget.json";
            var export = System.Text.Json.Nodes.JsonNode.Parse(json)!.AsObject();
            export["profile"] = System.Text.Json.JsonSerializer.SerializeToNode(profile,System.Text.Json.JsonSerializerOptions.Web);
            return Results.Json(export);
        }
        if (!delete || result is not true) return Results.Conflict(new { message="Oturum değişti. Tekrar giriş yap." });
        devices.RemoveUser(uid, db);
        await tx.CommitAsync(CancellationToken.None);
        return Results.NoContent();
    }
}
