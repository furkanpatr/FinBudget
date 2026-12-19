using System.Text.Json.Serialization;
using FinBudget.Api.Services;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using FinBudget.Api.Helpers;
using FinBudget.Api.Imports;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Mvc;
using Microsoft.VisualBasic.FileIO;
using Npgsql;

namespace FinBudget.Api.Endpoints;

public static class ExpenseImportEndpoints
{
    public record Revision(string Token, DateOnly Date,
        [property: JsonConverter(typeof(MoneyJsonConverter))] decimal Amount, string? Place = null, int? InstallmentCount = null);
    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    public record Selection(string Token, int CategoryId, int PaymentMethodId = 0,
        int? FuturePaymentId = null, int? ExistingExpenseId = null, bool SeparatePurchase = false,
        string? Place = null, int? AccountId = null, int? CardId = null, int? InstallmentCount = null);
    public record Confirmation(Selection[] Rows);
    private record Ticket(int UserId, byte[] Hash, DocumentRow Item, Dictionary<int, DateOnly> Plans, int[] Expenses);
    private record Candidate(int Id, DateOnly Date, int CategoryId, int PaymentMethodId, string? Place, int? AccountId, int? CardId, int? InstallmentCount);
    private record Approved(Ticket Ticket, Selection Choice, string Place);

    public static void MapExpenseImportEndpoints(this WebApplication app)
    {
        var group = app.MapGroup("/api/expense-imports").RequireAuthorization();
        group.MapPost("/preview", Preview)
            .RequireRateLimiting("import-preview")
            .WithMetadata(new RequestSizeLimitAttribute(9 * 1024 * 1024));
        group.MapPost("/revise", Revise)
            .WithMetadata(new RequestSizeLimitAttribute(128 * 1024));
        group.MapPost("/confirm", Confirm)
            .WithMetadata(new RequestSizeLimitAttribute(1024 * 1024));
    }

    private static ITimeLimitedDataProtector Protector(IDataProtectionProvider provider) =>
        provider.CreateProtector("FinBudget.ExpenseImports.v1").ToTimeLimitedDataProtector();

    private static async Task<IResult> Preview(HttpRequest request, ClaimsPrincipal user,
        IConfiguration config, IDataProtectionProvider provider, CancellationToken ct)
    {
        if (!UserIdHelper.TryGetUserId(user, out var uid)) return Results.Unauthorized();
        request.HttpContext.Response.Headers.CacheControl = "no-store";
        if (!request.HasFormContentType) return Results.StatusCode(415);
        ParsedDocument document;
        byte[] hash;
        try
        {
            var form = await request.ReadFormAsync(new FormOptions
            {
                MemoryBufferThreshold = DocumentReader.MaxBytes,
                MultipartBodyLengthLimit = DocumentReader.MaxBytes,
                ValueCountLimit = 2, ValueLengthLimit = 1024
            }, ct);
            if (form.Files.Count != 1 || form.Files["file"] is not { Length: > 0 } file)
                return Results.BadRequest(new { message = "file alanına tek bir dosya ekleyin." });
            if (file.Length > DocumentReader.MaxBytes) return Results.StatusCode(413);
            using var stream = new MemoryStream((int)file.Length);
            await file.CopyToAsync(stream, ct);
            var bytes = stream.ToArray();
            hash = SHA256.HashData(bytes);
            document = await new DocumentReader(config).ReadAsync(bytes,
                Path.GetExtension(file.FileName).ToLowerInvariant(), ct);
        }
        catch (Exception e) when (e is InvalidDataException or ImportFormatException)
        {
            return Results.BadRequest(new { message = e is ImportFormatException ? e.Message : "Dosya biçimini ve boyutunu kontrol edin." });
        }
        catch (Exception e) when (e is DecoderFallbackException or MalformedLineException or IOException
            or System.Text.RegularExpressions.RegexMatchTimeoutException)
        {
            return Results.BadRequest(new { message = "Belge okunamadı. Dosya biçimini kontrol edin." });
        }
        catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException
            || (e is OperationCanceledException && !ct.IsCancellationRequested))
        {
            return Results.Problem("Belge okuyucu şu anda kullanılamıyor.", statusCode: 503);
        }

        if (document.Rows.Count == 0)
            return Results.UnprocessableEntity(new { message = "Okunabilir gider bulunamadı.", document.ReviewLines });
        return await BuildPreview(uid, document, hash, config, provider, ct);
    }

    private static IResult? ReadTicket(ITimeLimitedDataProtector protector, string token, int uid, out Ticket ticket)
    {
        ticket = null!;
        if (string.IsNullOrWhiteSpace(token)) return Results.BadRequest();
        try { ticket = JsonSerializer.Deserialize<Ticket>(protector.Unprotect(token))!; }
        catch (Exception e) when (e is CryptographicException or FormatException or JsonException)
        {
            return Results.BadRequest(new { message = "Önizleme geçersiz veya süresi doldu. Belgeyi tekrar yükleyin." });
        }
        return ticket.UserId == uid ? null : Results.Forbid();
    }

    private static async Task<IResult> Revise(Revision revision, HttpResponse response, ClaimsPrincipal user,
        IConfiguration config, IDataProtectionProvider provider, CancellationToken ct)
    {
        if (!UserIdHelper.TryGetUserId(user, out var uid)) return Results.Unauthorized();
        response.Headers.CacheControl = "no-store";
        var error = ReadTicket(Protector(provider), revision.Token, uid, out var ticket);
        if (error != null) return error;
        var place = revision.Place?.Trim() ?? ticket.Item.Place;
        if (!Money.IsValid(revision.Amount) || !FinancialDate.Valid(revision.Date) ||
            place.Length is < 1 or > 100 || place.Any(char.IsControl))
            return Results.BadRequest(new { message = "Tarih, tutar ve iş yerini kontrol edin." });
        var count = revision.InstallmentCount ?? ticket.Item.InstallmentCount;
        if (!PaymentSource.ValidCount(count, revision.Amount, revision.Date) || ticket.Item.InstallmentNumber > count)
            return Results.BadRequest(new { message = "Taksit sayısı veya toplam tutar uygun değil." });
        var item = ticket.Item with { Date = revision.Date, Amount = revision.Amount, Place = place,
            InstallmentCount = count };
        return await BuildPreview(uid, new ParsedDocument([item], []), ticket.Hash, config, provider, ct);
    }

    private static async Task<IResult> BuildPreview(int uid, ParsedDocument document, byte[] hash,
        IConfiguration config, IDataProtectionProvider provider, CancellationToken ct)
    {
        var protector = Protector(provider);
        var rows = new List<object>();
        await using var db = new NpgsqlConnection(config.GetConnectionString("DefaultConnection"));
        await db.OpenAsync(ct);
        await using var query = new NpgsqlCommand("""
            WITH input AS (
                SELECT * FROM unnest(@numbers, @dates, @amounts, @counts, @statementDates) AS t(n,d,a,parts,printed)
            )
            SELECT i.n, 'plan', p.id, p.planned_date, p.category_id, p.payment_method_id, NULL::text, NULL::int, NULL::int, NULL::int
            FROM input i JOIN future_payments p ON p.user_id=@uid AND p.status='pending'
                AND p.amount=i.a AND p.planned_date BETWEEN i.d-3 AND i.d+3
                AND p.category_id IS NOT NULL AND p.payment_method_id IS NOT NULL
            UNION ALL
            SELECT i.n, 'expense', e.id, e.date, e.category_id, e.payment_method_id, e.place, e.account_id, e.card_id, e.installment_count::int
            FROM input i JOIN expenses e ON e.user_id=@uid AND e.amount=i.a
                AND (e.date=i.d OR (i.parts>1 AND e.installment_count=i.parts
                    AND (e.date=i.printed OR date_trunc('month',e.date::timestamp)=date_trunc('month',i.d::timestamp))))
            UNION ALL
            SELECT row_number, 'done', id, NULL, NULL, NULL, NULL, NULL, NULL, NULL
            FROM expense_imports WHERE user_id=@uid AND document_hash=@hash
            ORDER BY 1,2,3 LIMIT 3001;

            SELECT id, name FROM categories ORDER BY id;

            SELECT place, category_id FROM expenses
            WHERE user_id=@uid AND place IS NOT NULL
            ORDER BY date DESC, id DESC LIMIT 1000
            """, db);
        query.Parameters.AddWithValue("uid", uid);
        query.Parameters.AddWithValue("hash", hash);
        query.Parameters.AddWithValue("numbers", document.Rows.Select(r => r.Row).ToArray());
        query.Parameters.AddWithValue("dates", document.Rows.Select(r => r.Date).ToArray());
        query.Parameters.AddWithValue("amounts", document.Rows.Select(r => r.Amount).ToArray());
        query.Parameters.AddWithValue("counts", document.Rows.Select(r => r.InstallmentCount).ToArray());
        query.Parameters.AddWithValue("statementDates", document.Rows.Select(r => r.StatementDate ?? r.Date).ToArray());
        var done = new HashSet<int>();
        var plans = document.Rows.ToDictionary(r => r.Row, _ => new List<Candidate>());
        var expenses = document.Rows.ToDictionary(r => r.Row, _ => new List<Candidate>());
        await using var reader = await query.ExecuteReaderAsync(ct);
        int count = 0;
        while (await reader.ReadAsync(ct))
        {
            if (++count > 3000) return Results.BadRequest(new { message = "Daha az işlem içeren bir belge yükleyin." });
            var n = reader.GetInt32(0);
            var kind = reader.GetString(1);
            if (kind == "done") { done.Add(n); continue; }
            var list = kind == "plan" ? plans[n] : expenses[n];
            list.Add(new(reader.GetInt32(2), reader.GetFieldValue<DateOnly>(3), reader.GetInt32(4),
                reader.GetInt32(5), reader.IsDBNull(6) ? null : reader.GetString(6),
                reader.IsDBNull(7) ? null : reader.GetInt32(7), reader.IsDBNull(8) ? null : reader.GetInt32(8),
                reader.IsDBNull(9) ? null : reader.GetInt32(9)));
        }
        var categories = new Dictionary<int, string>();
        await reader.NextResultAsync(ct);
        while (await reader.ReadAsync(ct))
            categories.Add(reader.GetInt32(0), reader.GetString(1));
        var history = new MerchantHistory();
        await reader.NextResultAsync(ct);
        while (await reader.ReadAsync(ct))
            history.Add(reader.GetString(0), reader.GetInt32(1));

        foreach (var item in document.Rows)
        {
            var p = plans[item.Row];
            var e = expenses[item.Row];
            var ticket = new Ticket(uid, hash, item, p.ToDictionary(x => x.Id, x => x.Date), e.Select(x => x.Id).ToArray());
            var token = done.Contains(item.Row) ? null :
                protector.Protect(JsonSerializer.Serialize(ticket), TimeSpan.FromMinutes(15));
            var merchant = MerchantHistory.Key(item.Place);
            var matches = e.Select(x => ExplainMatch(x, item, merchant))
                .OrderByDescending(x => x.SameMerchant).ToArray();
            var strong = matches.Where(x => x.SameMerchant && x.InstallmentCount == item.InstallmentCount
                && (!item.IsStatement || x.PaymentMethodId == 3)).ToArray();
            rows.Add(new { item.Row, item.Date, item.Amount, item.Place, token,
                item.InstallmentNumber, item.InstallmentCount, item.InstallmentAmount, item.StatementDate,
                paymentMethodId = item.IsStatement || item.InstallmentCount > 1 ? (int?)3 : null,
                categorySuggestion = token == null ? null : history.Suggest(merchant, categories),
                suggestedExpenseId = token != null && strong.Length == 1 ? (int?)strong[0].Id : null,
                alreadyImported = token == null, futurePayments = p, existingExpenses = matches });
        }
        return Results.Ok(new { rows, document.ReviewLines,
            categories = categories.Select(x => new { id = x.Key, name = x.Value }) });
    }

    private record ExpenseMatch(int Id, DateOnly Date, int CategoryId, int PaymentMethodId,
        string? Place, int? AccountId, int? CardId, int? InstallmentCount, bool SameMerchant, string MatchReason);

    private static ExpenseMatch ExplainMatch(Candidate expense, DocumentRow item, string? merchant)
    {
        var sameMerchant = merchant != null && merchant == MerchantHistory.Key(expense.Place);
        var reason = expense.Date == item.Date ? "Tarih ve tutar aynı."
            : expense.Date == item.StatementDate ? "Ekstre tarihi, toplam tutar ve taksit sayısı aynı."
            : "İlk taksit ayı, toplam tutar ve taksit sayısı aynı.";
        if (sameMerchant) reason += " İş yeri de aynı.";
        if (expense.InstallmentCount != item.InstallmentCount) reason += " Taksit sayısı farklı.";
        if (item.IsStatement && expense.PaymentMethodId != 3) reason += " Ödeme yöntemi kart değil.";
        return new(expense.Id, expense.Date, expense.CategoryId, expense.PaymentMethodId, expense.Place,
            expense.AccountId, expense.CardId, expense.InstallmentCount, sameMerchant, reason);
    }

    private static async Task<IResult> Confirm(Confirmation confirmation, ClaimsPrincipal user,
        IConfiguration config, IDataProtectionProvider provider, CancellationToken ct)
    {
        if (!UserIdHelper.TryGetUserId(user, out var uid)) return Results.Unauthorized();
        if (confirmation.Rows is not { Length: >= 1 and <= 500 }) return Results.BadRequest();
        var protector = Protector(provider);
        var approved = new List<Approved>();
        foreach (var choice in confirmation.Rows)
        {
            if (choice == null || string.IsNullOrWhiteSpace(choice.Token) ||
                choice.CategoryId <= 0 || choice.PaymentMethodId < 0) return Results.BadRequest();
            var error = ReadTicket(protector, choice.Token, uid, out var ticket);
            if (error != null) return error;
            var place = choice.Place?.Trim() ?? ticket.Item.Place;
            if (place.Length is < 1 or > 100 || place.Any(char.IsControl) || !Money.IsValid(ticket.Item.Amount)
                || (choice.FuturePaymentId is int pid && !ticket.Plans.ContainsKey(pid))
                || (choice.ExistingExpenseId is int eid && (!ticket.Expenses.Contains(eid) || choice.SeparatePurchase)))
                return Results.BadRequest();
            int? count = choice.InstallmentCount ?? (ticket.Item.InstallmentCount > 1 ? ticket.Item.InstallmentCount : null);
            if (choice.InstallmentCount != null && ticket.Item.InstallmentCount > 1 && count != ticket.Item.InstallmentCount)
                return Results.BadRequest(new { message = "Taksit sayısını önizlemede düzeltin." });
            var source = new PaymentSource(choice.AccountId, choice.CardId, count);
            int method = source.ResolveMethod(choice.PaymentMethodId);
            if (method == 0 && ticket.Item.IsStatement) method = 3;
            if (method <= 0 || !source.IsValid(method, ticket.Item.Amount, ticket.Item.Date))
                return Results.BadRequest(new { message = "Ödeme yöntemi, kart veya taksit sayısı uygun değil." });
            approved.Add(new(ticket, choice with { PaymentMethodId = method, InstallmentCount = count }, place));
        }

        await using var db = new NpgsqlConnection(config.GetConnectionString("DefaultConnection"));
        await db.OpenAsync(ct);
        await using var tx = await db.BeginTransactionAsync(ct);
        try
        {
            var service = new PaymentService(db, tx, uid);
            var planIds = approved.Select(x => x.Choice.FuturePaymentId).OfType<int>().Distinct().ToArray();
            var plans = await service.LockAsync(planIds, ct);
            var results = new List<object>();
            foreach (var entry in approved)
            {
                var (ticket, choice, place) = entry;
                var item = ticket.Item;
                PaymentService.Plan? plan = null;
                if (choice.FuturePaymentId is int pid &&
                    (!plans.TryGetValue(pid, out plan) || plan.Date != ticket.Plans[pid]))
                    return Conflict();

                var purchase = new PaymentService.Purchase(item.Date, item.Amount, choice.CategoryId,
                    choice.PaymentMethodId, place, choice.ExistingExpenseId, choice.SeparatePurchase,
                    new PaymentSource(choice.AccountId, choice.CardId, choice.InstallmentCount),
                    item.IsStatement && item.InstallmentCount > 1 ? item.StatementDate ?? item.Date : null);
                var id = await service.RecordAsync(plan, purchase, fromDocument: true, ct);
                if (id == null) return Conflict();
                await SaveSourceAsync(db, tx, ticket, id.Value, choice.FuturePaymentId, ct);
                results.Add(new { entry.Ticket.Item.Row, expenseId = id, entry.Choice.FuturePaymentId,
                    created = entry.Choice.ExistingExpenseId == null });
            }
            await tx.CommitAsync(ct);
            return Results.Ok(new { rows = results });
        }
        catch (PostgresException ex) when (ex.SqlState == PostgresErrorCodes.UniqueViolation)
        {
            return Conflict();
        }
        catch (PostgresException ex) when (ex.SqlState == PostgresErrorCodes.ForeignKeyViolation)
        {
            return Results.BadRequest(new { message = "Kategori veya ödeme yöntemini kontrol edin." });
        }
        static IResult Conflict() => Results.Conflict(new
        {
            message = "İşlem kayıtlı, değişmiş veya başka bir giderle eşleşiyor. Önizlemeyi yenileyin. Hiçbir satır kaydedilmedi."
        });
    }

    private static async Task SaveSourceAsync(NpgsqlConnection db, NpgsqlTransaction tx,
        Ticket ticket, int expense, int? payment, CancellationToken ct)
    {
        await using var link = new NpgsqlCommand("""
            INSERT INTO expense_imports(user_id,document_hash,row_number,expense_id,future_payment_id)
            VALUES(@uid,@hash,@row,@expense,@payment)
            """, db, tx);
        link.Parameters.AddWithValue("uid", ticket.UserId);
        link.Parameters.AddWithValue("hash", ticket.Hash);
        link.Parameters.AddWithValue("row", ticket.Item.Row);
        link.Parameters.AddWithValue("expense", expense);
        link.Parameters.AddWithValue("payment", NpgsqlTypes.NpgsqlDbType.Integer, (object?)payment ?? DBNull.Value);
        await link.ExecuteNonQueryAsync(ct);
    }
}
