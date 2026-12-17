using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using FinBudget.Api.Imports;

namespace FinBudget.Api.Tests;

public class DocumentParserTests
{
    [Fact]
    public void Transfers_UseDirectionBeforeAmountSign()
    {
        var doc = DocumentParser.Csv("""
            Tarih;Açıklama;Tutar;İşlem Türü
            16.12.2026;Örnek;125,50;Gelen EFT
            16.12.2026;Örnek;-125,50;Giden EFT
            16.12.2026;Örnek;125,50;EFT
            16.12.2026;Gelen FAST;-125,50;Borç
            16.12.2026;Örnek;125,50;Havale Giriş
            """);
        var item = Assert.Single(doc.Rows);
        Assert.Equal(3, item.Row);
        Assert.Equal(125.50m, item.Amount);
        Assert.Equal(new[] { 2, 4, 5, 6 }, doc.ReviewLines);
    }

    [Fact]
    public void Pdf_ShortYearAndEveryUnrecognizedLineAreAccountedFor()
    {
        var doc = DocumentParser.Pdf("""
            16.12.2026 Market 75,50 TL
            17.12.26 Kafe 300,00 TL
            18/12/26 GELEN EFT 500,00 TL
            19-12-26 HAVALE 512,00 TL
            Kafe 99,00
            31.02.26 Market 100,00
            20/12/26 GİDEN EFT 25,00
            """);
        Assert.Equal(3, doc.Rows.Count);
        Assert.Equal(new DateOnly(2026, 12, 17), doc.Rows[1].Date);
        Assert.Equal(300m, doc.Rows[1].Amount);
        Assert.Equal(new[] { 3, 4, 5, 6 }, doc.ReviewLines);
    }

    [Fact]
    public void Receipt_UsesTotalNotTax()
    {
        var row = Assert.Single(DocumentParser.Receipt(
            "Örnek Market\nTarih 16.12.2026\nTOPKDV 12,00\nTOPLAM *1.250,50\nKREDİ KARTI 1.250,50").Rows);
        Assert.Equal(1250.50m, row.Amount);
        Assert.Equal("Örnek Market", row.Place);
        Assert.Equal(new DateOnly(2026,12,16), row.Date);
    }

    [Fact]
    public void Receipt_RejectsAmbiguousTotals() =>
        Assert.Throws<ImportFormatException>(() =>
            DocumentParser.Receipt("Market\n16.12.2026\nTOPLAM 12,50\nTOPLAM 50,00"));

    [Fact]
    public void Pdf_DoesNotImportCreditsBalancesOrFractions()
    {
        var doc = DocumentParser.Pdf("""
            16/12/2026   Örnek Kafe     15,30 TL
            16/12/2026   İADE           10,00
            16/12/2026   Market    35,00  150,00
            16/12/2026   Mağaza         1.005
            """);
        Assert.Equal(15.30m, Assert.Single(doc.Rows).Amount);
        Assert.Equal(3, doc.ReviewLines.Count);
    }

    [Fact]
    public void Csv_SkipsCreditsAndForeignCurrency()
    {
        var doc = DocumentParser.Csv("""
            Tarih;Açıklama;Tutar;Para Birimi;Borç/Alacak
            16.12.2026;Market;100,00;TL;Alacak
            17.12.2026;Market;110,00;EUR;Borç
            18.12.2026;Kafe;-35,00;TRY;Borç
            """);
        Assert.Equal(35m, Assert.Single(doc.Rows).Amount);
        Assert.Equal(2, doc.ReviewLines.Count);
    }

    [Fact]
    public void Csv_QuotedFieldsAndInvalidDates()
    {
        var doc = DocumentParser.Csv("Tarih,Açıklama,Tutar\n2026-12-16,\"Kafe, Merkez\",\"34,90\"\n31.02.2026,B,10.50");
        Assert.Equal("Kafe, Merkez", Assert.Single(doc.Rows).Place);
        Assert.Single(doc.ReviewLines);
    }
}

public class ExpenseImportTests : IClassFixture<CustomWebApplicationFactory>
{
    private const string Prefix = "/api/expense-imports/";
    private const string Statement = "İşlem Tarihi;Açıklama;Tutar\n16.12.2026;Deneme;75,50\n17.12.2026;Kafe;20,00";
    private readonly CustomWebApplicationFactory factory;
    public ExpenseImportTests(CustomWebApplicationFactory factory) => this.factory = factory;

    private async Task<HttpClient> Client()
    {
        var client = factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new("Bearer", await TestAuthHelper.RegisterAndLoginAsync(client));
        return client;
    }

    private static async Task<JsonElement> Preview(HttpClient client, string csv = Statement)
    {
        using var form = new MultipartFormDataContent();
        form.Add(new ByteArrayContent(Encoding.UTF8.GetBytes(csv)), "file", "test.csv");
        var response = await client.PostAsync(Prefix + "preview", form);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("rows");
    }

    private static object Choice(JsonElement row, int? plan = null, int? existing = null, int category = 1) =>
        new { token = row.GetProperty("token").GetString(), categoryId = category, paymentMethodId = 3,
            futurePaymentId = plan, existingExpenseId = existing };

    private static Task<HttpResponseMessage> Confirm(HttpClient client, params object[] rows) =>
        client.PostAsJsonAsync(Prefix + "confirm", new { rows });

    private static async Task<int> Expense(HttpClient client, string place, int categoryId, decimal amount = 10m)
    {
        var response = await client.PostAsJsonAsync("/api/expenses", new {
            categoryId, amount, date = "2026-12-16", place, description = "Test", paymentMethodId = 3
        });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetInt32();
    }

    [Fact]
    public async Task CategorySuggestion_UsesOnlyPersonalHistoryAndAllowsOverride()
    {
        using var client = await Client();
        using var other = await Client();
        const string csv = "Tarih;Açıklama;Tutar\n17.12.2026;İNCİ KAFE;70,00";
        await Expense(client, "İnci-Kafe", 1);
        Assert.Equal(JsonValueKind.Null, (await Preview(client, csv))[0].GetProperty("categorySuggestion").ValueKind);
        await Expense(client, "inci   kafe", 1);
        await Expense(client, "İnci Kafe", 5);
        await Expense(client, "İnci Kafe 2", 5);
        Assert.Equal(JsonValueKind.Null, (await Preview(other, csv))[0].GetProperty("categorySuggestion").ValueKind);
        var row = (await Preview(client, csv))[0];
        var suggestion = row.GetProperty("categorySuggestion");
        Assert.Equal(1, suggestion.GetProperty("categoryId").GetInt32());
        Assert.Equal("Yemek", suggestion.GetProperty("categoryName").GetString());
        Assert.Equal(2, suggestion.GetProperty("supportingCount").GetInt32());
        Assert.Equal(3, suggestion.GetProperty("historyCount").GetInt32());
        Assert.Equal(HttpStatusCode.OK, (await Confirm(client, Choice(row, category: 5))).StatusCode);
        var saved = await client.GetFromJsonAsync<JsonElement>("/api/expenses");
        Assert.Equal(5, saved.GetArrayLength());
        Assert.Equal(5, saved.EnumerateArray().Single(x => x.GetProperty("amount").GetDecimal() == 70m)
            .GetProperty("categoryId").GetInt32());
        var next = (await Preview(client, csv.Replace("70,00", "80,00")))[0];
        Assert.Equal(JsonValueKind.Null, next.GetProperty("categorySuggestion").ValueKind);
    }

    [Fact]
    public async Task Revision_RefreshesCategoriesAndExplainsPossibleDuplicates()
    {
        using var client = await Client();
        await Expense(client, "Başka yer", 2, 75.5m);
        var id = await Expense(client, "Kıyı Kafe", 1, 75.5m);
        await Expense(client, "Kıyı Kafe", 1);
        var initial = (await Preview(client))[0];
        Assert.Equal(JsonValueKind.Null, initial.GetProperty("suggestedExpenseId").ValueKind);
        var revision = new { token = initial.GetProperty("token").GetString(), date = "2026-12-16",
            amount = 75.5m, place = "KIYI KAFE" };
        var response = await client.PostAsJsonAsync(Prefix + "revise", revision);
        var preview = await response.EnsureSuccessStatusCode().Content.ReadFromJsonAsync<JsonElement>();
        Assert.Contains(preview.GetProperty("categories").EnumerateArray(), x => x.GetProperty("name").GetString() == "Yemek");
        var row = preview.GetProperty("rows")[0];
        Assert.Equal(1, row.GetProperty("categorySuggestion").GetProperty("categoryId").GetInt32());
        Assert.Equal(id, row.GetProperty("suggestedExpenseId").GetInt32());
        var matches = row.GetProperty("existingExpenses");
        Assert.Equal(id, matches[0].GetProperty("id").GetInt32());
        Assert.Contains("İş yeri", matches[0].GetProperty("matchReason").GetString());
        Assert.False(matches[1].GetProperty("sameMerchant").GetBoolean());
        Assert.Equal(HttpStatusCode.Conflict, (await Confirm(client, Choice(row))).StatusCode);
        await Expense(client, "Kıyı Kafe", 1, 75.5m);
        var again = await client.PostAsJsonAsync(Prefix + "revise", revision);
        var updated = await again.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(JsonValueKind.Null, updated.GetProperty("rows")[0].GetProperty("suggestedExpenseId").ValueKind);
    }

    private static async Task<int> Plan(HttpClient client)
    {
        var response = await client.PostAsJsonAsync("/api/future-payments", new {
            categoryId = 1, amount = 75.50m, plannedDate = "2026-12-15", importanceLevel = "high", paymentMethodId = 3
        });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetInt32();
    }

    private async Task Check(int id, int count, string status)
    {
        await using var db = await PaymentTestDatabase.OpenAsync(factory);
        await using var cmd = db.CreateCommand();
        cmd.CommandText = """
            SELECT p.status, (SELECT count(*) FROM expenses WHERE user_id=p.user_id),
              (SELECT count(*) FROM future_payment_history WHERE future_payment_id=p.id AND action='paid'),
              (SELECT count(*) FROM expense_imports WHERE user_id=p.user_id)
            FROM future_payments p WHERE id=@id
            """;
        cmd.Parameters.AddWithValue("id", id);
        await using var r = await cmd.ExecuteReaderAsync();
        Assert.True(await r.ReadAsync());
        Assert.Equal(status, r.GetString(0));
        Assert.Equal(count, r.GetInt64(1));
        Assert.Equal(count, r.GetInt64(2));
        Assert.Equal(count, r.GetInt64(3));
    }

    [Fact]
    public async Task Approval_AtomicAndScoped()
    {
        using var client = await Client();
        using var other = await Client();
        int plan = await Plan(client);
        var rows = await Preview(client);
        Assert.Equal(plan, rows[0].GetProperty("futurePayments")[0].GetProperty("id").GetInt32());
        Assert.Empty((await Preview(other))[0].GetProperty("futurePayments").EnumerateArray());
        var first = Choice(rows[0], plan);
        Assert.Equal(HttpStatusCode.Forbidden, (await Confirm(other, first)).StatusCode);
        await Check(plan, 0, "pending");
        Assert.Equal(HttpStatusCode.BadRequest, (await Confirm(client, first, Choice(rows[1], category: 999999))).StatusCode);
        await Check(plan, 0, "pending");
        var responses = await Task.WhenAll(Confirm(client, first), Confirm(client, first));
        Assert.Single(responses, r => r.StatusCode == HttpStatusCode.OK);
        Assert.Single(responses, r => r.StatusCode == HttpStatusCode.Conflict);
        await Check(plan, 1, "paid");
        Assert.True((await Preview(client))[0].GetProperty("alreadyImported").GetBoolean());
    }

    [Fact]
    public async Task ChangedPlan_RequiresNewPreview()
    {
        using var client = await Client();
        var plan = await Plan(client);
        var first = (await Preview(client))[0];
        var response = await client.PatchAsJsonAsync($"/api/future-payments/{plan}/postpone",
            new { newPlannedDate = "2026-12-17" });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await Confirm(client, Choice(first, plan))).StatusCode);
        await Check(plan, 0, "pending");
    }

    [Fact]
    public async Task RejectsEditedTokenAndUnknownPlan()
    {
        using var client = await Client();
        var row = (await Preview(client))[0];
        Assert.Equal(HttpStatusCode.BadRequest, (await Confirm(client, Choice(row, 123))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Confirm(client,
            new { token = "bad", categoryId = 1, paymentMethodId = 3 })).StatusCode);
    }

    [Fact]
    public async Task SamePurchase_InAnotherDocument_ReusesExpense()
    {
        using var client = await Client();
        var first = (await Preview(client))[0];
        Assert.Equal(HttpStatusCode.OK, (await Confirm(client, Choice(first))).StatusCode);
        var again = (await Preview(client, Statement.Replace("Deneme","Market")))[0];
        var id = again.GetProperty("existingExpenses")[0].GetProperty("id").GetInt32();
        Assert.Equal(HttpStatusCode.Conflict, (await Confirm(client, Choice(again))).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Confirm(client, Choice(again, existing: id))).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await Confirm(client, Choice(again, existing: id))).StatusCode);
        Assert.Single((await Preview(client))[0].GetProperty("existingExpenses").EnumerateArray());
    }

    [Fact]
    public async Task Revise_RefreshesCandidatesAndKeepsOriginalRowIdentity()
    {
        using var client = await Client();
        using var other = await Client();
        int plan = await Plan(client);
        var row = (await Preview(client))[1];
        Assert.Empty(row.GetProperty("futurePayments").EnumerateArray());
        var token = row.GetProperty("token").GetString();
        var correction = new { token, amount = 75.50m, date = "2026-12-14", place = "Düzeltilmiş" };
        Assert.Equal(HttpStatusCode.Forbidden, (await other.PostAsJsonAsync(Prefix + "revise", correction)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync(Prefix + "revise",
            new { token, amount = 1.005m, date = "2026-12-14" })).StatusCode);
        var response = await client.PostAsJsonAsync(Prefix + "revise", correction);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var revised = (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("rows")[0];
        Assert.Equal("2026-12-14", revised.GetProperty("date").GetString());
        Assert.Equal(plan, revised.GetProperty("futurePayments")[0].GetProperty("id").GetInt32());
        await Check(plan, 0, "pending");
        Assert.Equal(HttpStatusCode.OK, (await Confirm(client, Choice(revised, plan))).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await Confirm(client, Choice(row))).StatusCode);
        await Check(plan, 1, "paid");
        var expense = (await client.GetFromJsonAsync<JsonElement>("/api/expenses"))[0];
        Assert.Equal("Düzeltilmiş", expense.GetProperty("place").GetString());
        Assert.Equal("2026-12-14", expense.GetProperty("date").GetString());
        Assert.Equal(75.50m, expense.GetProperty("amount").GetDecimal());
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task BothPaymentPaths_CreateOneProtectedExpenseAndReportIt(bool manual)
    {
        using var client = await Client();
        using var other = await Client();
        var plan = await Plan(client);
        var url = $"/api/future-payments/{plan}";
        var result = manual
            ? await client.PatchAsJsonAsync(url + "/pay", new { date = "2026-12-16" })
            : await Confirm(client, Choice((await Preview(client))[0], plan));
        Assert.Equal(HttpStatusCode.OK, result.StatusCode);
        var payment = await client.GetFromJsonAsync<JsonElement>(url);
        var expenseId = payment.GetProperty("expenseId").GetInt32();
        var expenseUrl = $"/api/expenses/{expenseId}";
        var expense = await client.GetFromJsonAsync<JsonElement>(expenseUrl);
        Assert.Equal(plan, expense.GetProperty("futurePaymentId").GetInt32());
        Assert.Equal("2026-12-16", expense.GetProperty("date").GetString());
        var changes = new { categoryId = 1, amount = 20m, date = "2026-12-16",
            place = "Test", description = "Test", paymentMethodId = 3 };
        Assert.Equal(HttpStatusCode.NotFound, (await other.DeleteAsync(expenseUrl)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await client.PutAsJsonAsync(expenseUrl, changes)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await client.DeleteAsync(expenseUrl)).StatusCode);
        var summary = await client.GetFromJsonAsync<JsonElement>("/api/reports/summary");
        Assert.Equal(75.50m, summary.GetProperty("totalExpense").GetDecimal());
        Assert.Equal(1, summary.GetProperty("expenseCount").GetInt32());
        Assert.Single(await PaymentTestDatabase.ReadHistoryAsync(factory, plan));
    }

    [Fact]
    public async Task ManualPayment_RequiresChoiceForMatchingImportAndReusesExpense()
    {
        using var client = await Client();
        var row = (await Preview(client))[0];
        var result = await Confirm(client, Choice(row));
        var id = (await result.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("rows")[0].GetProperty("expenseId").GetInt32();
        int plan = await Plan(client);
        var url = $"/api/future-payments/{plan}/pay";
        Assert.Equal(HttpStatusCode.Conflict, (await client.PatchAsJsonAsync(url, new { date = "2026-12-16" })).StatusCode);
        Assert.Empty(await PaymentTestDatabase.ReadHistoryAsync(factory, plan));
        Assert.Equal(HttpStatusCode.OK, (await client.PatchAsJsonAsync(url,
            new { date = "2026-12-16", existingExpenseId = id })).StatusCode);
        await Check(plan, 1, "paid");
    }

    [Fact]
    public async Task ManualAndImportedPayment_OnlyOneWins()
    {
        using var client = await Client();
        int plan = await Plan(client);
        var row = (await Preview(client))[0];
        var responses = await Task.WhenAll(
            client.PatchAsJsonAsync($"/api/future-payments/{plan}/pay", new { date = "2026-12-16" }),
            Confirm(client, Choice(row, plan)));
        Assert.Single(responses, r => r.StatusCode == HttpStatusCode.OK);
        Assert.Single(responses, r => r.StatusCode is HttpStatusCode.Conflict or HttpStatusCode.BadRequest);
        Assert.Single((await client.GetFromJsonAsync<JsonElement>("/api/expenses")).EnumerateArray());
        Assert.Single(await PaymentTestDatabase.ReadHistoryAsync(factory, plan));
    }

    [Fact]
    public async Task DisciplineScore_UsesPaymentDateNotUploadDate()
    {
        using var client = await Client();
        var date = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-10));
        var response = await client.PostAsJsonAsync("/api/future-payments", new
        {
            categoryId = 1, amount = 75.50m, plannedDate = date, importanceLevel = "high", paymentMethodId = 3
        });
        var id = (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetInt32();
        var row = (await Preview(client, $"Tarih;Açıklama;Tutar\n{date:yyyy-MM-dd};Deneme;75,50"))[0];
        Assert.Equal(HttpStatusCode.OK, (await Confirm(client, Choice(row, id))).StatusCode);
        var score = await client.GetFromJsonAsync<JsonElement>("/api/reports/financial-discipline-score");
        Assert.Equal(1, score.GetProperty("onTimePayments").GetInt32());
        Assert.Equal(0, score.GetProperty("latePayments").GetInt32());
    }
}
