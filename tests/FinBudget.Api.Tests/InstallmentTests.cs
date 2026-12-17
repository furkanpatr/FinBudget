using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using FinBudget.Api.Imports;

namespace FinBudget.Api.Tests;

public class InstallmentTests(CustomWebApplicationFactory factory) : IClassFixture<CustomWebApplicationFactory>
{
    private async Task<HttpClient> Login()
    {
        var client = factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new("Bearer", await TestAuthHelper.RegisterAndLoginAsync(client));
        return client;
    }

    private static async Task<int> Create(HttpClient client, string path, object body)
    {
        var response = await client.PostAsJsonAsync("/api/" + path, body);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetInt32();
    }

    private static object Expense(int? cardId, decimal amount, int parts, string date = "2028-01-31") =>
        new { categoryId = 1, amount, date, place = "Mağaza", description = "Deneme", cardId, installmentCount = parts };

    private static async Task<JsonElement> Preview(HttpClient client, string line)
    {
        using var form = new MultipartFormDataContent();
        form.Add(new ByteArrayContent(Encoding.UTF8.GetBytes("Tarih;Açıklama;Tutar;Taksit\n" + line)), "file", "test.csv");
        var res = await client.PostAsync("/api/expense-imports/preview", form);
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        return (await res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("rows")[0];
    }

    private static Task<HttpResponseMessage> Confirm(HttpClient client, JsonElement row, int cardId, int? existingExpenseId = null) =>
        client.PostAsJsonAsync("/api/expense-imports/confirm", new
        {
            rows = new[] { new { token = row.GetProperty("token").GetString(), categoryId = 1, cardId, existingExpenseId } }
        });

    [Fact]
    public void StatementAmounts_RepresentOnePart()
    {
        var doc = DocumentParser.Pdf("""
            16.12.2026 Mağaza 500 TL 1/6 taksit
            16.01.2027 Mağaza 2/6 500,00 TL
            16.01.2027 Hatalı 7/6 500,00 TL
            16.01.2027 Hatalı 0/6 500,00 TL
            """);
        Assert.Equal(2, doc.Rows.Count);
        Assert.Equal(2, doc.ReviewLines.Count);
        Assert.All(doc.Rows, row =>
        {
            Assert.Equal(3000m, row.Amount);
            Assert.Equal(500m, row.InstallmentAmount);
            Assert.Equal(new DateOnly(2026,12,16), row.Date);
        });
        var csv = DocumentParser.Csv("Tarih;Açıklama;Tutar\n16.12.2026;Mağaza;500 TL 1/6 taksit");
        Assert.Equal(3000m, Assert.Single(csv.Rows).Amount);
    }

    [Fact]
    public async Task NamedSources_ArePrivateAndArchivePreservesHistory()
    {
        using var client = await Login();
        using var other = await Login();
        var account = await Create(client, "accounts", new { name = "Maaş" });
        var card = await Create(client, "cards", new { name = "Market" });
        Assert.Empty((await other.GetFromJsonAsync<JsonElement>("/api/cards")).EnumerateArray());
        Assert.Equal(HttpStatusCode.NotFound, (await other.PutAsJsonAsync($"/api/accounts/{account}", new { name = "Başka" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await other.PostAsJsonAsync("/api/expenses", Expense(card, 25, 2))).StatusCode);
        var income = new { incomeCategoryId = 1, accountId = account, amount = 15.50m, date = "2028-01-01" };
        Assert.Equal(HttpStatusCode.BadRequest, (await other.PostAsJsonAsync("/api/incomes", income)).StatusCode);
        await Create(client, "incomes", income);
        Assert.Equal(HttpStatusCode.OK, (await client.PutAsJsonAsync($"/api/accounts/{account}", new { name = "Günlük" })).StatusCode);
        var stored = (await client.GetFromJsonAsync<JsonElement>("/api/incomes"))[0];
        Assert.Equal("Günlük", stored.GetProperty("accountName").GetString());
        var id = await Create(client, "expenses", new { categoryId = 1, amount = 600m, date = "2028-01-02",
            place = "Test", description = "Test", accountId = account });
        Assert.Equal("Günlük", (await client.GetFromJsonAsync<JsonElement>($"/api/expenses/{id}")).GetProperty("accountName").GetString());
        int purchase = await Create(client, "expenses", Expense(card, 100, 3));
        Assert.Equal(HttpStatusCode.OK, (await client.PatchAsJsonAsync($"/api/cards/{card}/archive", new { archived = true })).StatusCode);
        Assert.Empty((await client.GetFromJsonAsync<JsonElement>("/api/cards")).EnumerateArray());
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync("/api/expenses", Expense(card, 200, 2))).StatusCode);
        var previous = await client.GetFromJsonAsync<JsonElement>($"/api/expenses/{purchase}");
        Assert.Equal("Market", previous.GetProperty("cardName").GetString());
        Assert.Empty((await other.GetFromJsonAsync<JsonElement>($"/api/installments?expenseId={purchase}")).EnumerateArray());
    }

    [Fact]
    public async Task MonthlyAllocation_UsesExactCentsAndOriginalDay()
    {
        using var client = await Login();
        int id = await Create(client, "expenses", Expense(null, 100, 3));
        var expense = await client.GetFromJsonAsync<JsonElement>($"/api/expenses/{id}");
        Assert.Equal(3, expense.GetProperty("paymentMethodId").GetInt32());
        var rows = await client.GetFromJsonAsync<JsonElement>($"/api/installments?expenseId={id}");
        Assert.Equal(3, rows.GetArrayLength());
        Assert.Equal("2028-02-29", rows[1].GetProperty("date").GetString());
        Assert.Equal("2028-03-31", rows[2].GetProperty("date").GetString());
        Assert.Equal(33.34m, rows[0].GetProperty("amount").GetDecimal());
        Assert.Equal(100m, rows.EnumerateArray().Sum(x => x.GetProperty("amount").GetDecimal()));
        var report = await client.GetFromJsonAsync<JsonElement>("/api/reports/range?startDate=2028-02-01&endDate=2028-02-29");
        Assert.Equal(33.33m, report.GetProperty("totalExpense").GetDecimal());
        await Create(client, "budget-limits", new { categoryId = 1, amount = 150, period = "2028-02-01" });
        Assert.Equal(33.33m, (await client.GetFromJsonAsync<JsonElement>("/api/budget-limits"))[0].GetProperty("spentAmount").GetDecimal());
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync("/api/expenses", Expense(null, 0.02m, 3))).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.PutAsJsonAsync($"/api/expenses/{id}", Expense(null, 300, 6))).StatusCode);
        Assert.Equal(6, (await client.GetFromJsonAsync<JsonElement>("/api/installments")).GetArrayLength());
        Assert.Equal(HttpStatusCode.OK, (await client.DeleteAsync($"/api/expenses/{id}")).StatusCode);
        Assert.Empty((await client.GetFromJsonAsync<JsonElement>("/api/installments")).EnumerateArray());
    }

    [Fact]
    public async Task SubsequentStatement_ReusesPlan()
    {
        using var client = await Login();
        var card = await Create(client, "cards", new { name = "Günlük" });
        var first = await Preview(client, "31.01.2028;Mağaza;500,00;1/6");
        Assert.Equal(3000m, first.GetProperty("amount").GetDecimal());
        Assert.Equal(3, first.GetProperty("paymentMethodId").GetInt32());
        Assert.Equal(HttpStatusCode.OK, (await Confirm(client, first, card)).StatusCode);
        var next = await Preview(client, "29.02.2028;Mağaza;500,00;2/6");
        var candidate = Assert.Single(next.GetProperty("existingExpenses").EnumerateArray());
        Assert.Equal(HttpStatusCode.Conflict, (await Confirm(client, next, card)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Confirm(client, next, card, candidate.GetProperty("id").GetInt32())).StatusCode);
        Assert.Single((await client.GetFromJsonAsync<JsonElement>("/api/expenses")).EnumerateArray());
        var originalDate = await Preview(client, "31.01.2028;Mağaza;500,00;3/6");
        Assert.Single(originalDate.GetProperty("existingExpenses").EnumerateArray());
        Assert.Equal(HttpStatusCode.Conflict, (await Confirm(client, originalDate, card)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Confirm(client, originalDate, card, candidate.GetProperty("id").GetInt32())).StatusCode);
        var plans = await client.GetFromJsonAsync<JsonElement>("/api/installments");
        Assert.Equal(6, plans.GetArrayLength());
        Assert.All(plans.EnumerateArray(), p => Assert.Equal(500m, p.GetProperty("amount").GetDecimal()));
    }

    [Fact]
    public async Task Statement_DefaultsToCardEvenWithoutSavedCard()
    {
        using var client = await Login();
        var row = await Preview(client, "16.12.2026;Kafe;80,00;");
        Assert.Equal(3, row.GetProperty("paymentMethodId").GetInt32());
        var res = await client.PostAsJsonAsync("/api/expense-imports/confirm", new
        {
            rows = new[] { new { token = row.GetProperty("token").GetString(), categoryId = 1 } }
        });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var expense = (await client.GetFromJsonAsync<JsonElement>("/api/expenses"))[0];
        Assert.Equal(3, expense.GetProperty("paymentMethodId").GetInt32());
        Assert.Equal(JsonValueKind.Null, expense.GetProperty("cardId").ValueKind);
    }

    [Fact]
    public async Task Summary_ExcludesFutureMonthsAndShowsFirstPart()
    {
        using var client = await Login();
        var now = TimeZoneInfo.ConvertTimeBySystemTimeZoneId(DateTime.UtcNow, "Europe/Istanbul");
        var first = new DateOnly(now.Year, now.Month, 1).ToString("yyyy-MM-dd");
        await Create(client, "expenses", Expense(null, 3000m, 6, first));
        var summary = await client.GetFromJsonAsync<JsonElement>("/api/reports/summary");
        Assert.Equal(500m, summary.GetProperty("totalExpense").GetDecimal());
        Assert.Equal(1, summary.GetProperty("expenseCount").GetInt32());
    }
}
