using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace FinBudget.Api.Tests;

public class DashboardTests(CustomWebApplicationFactory factory) : IClassFixture<CustomWebApplicationFactory>
{
    [Fact]
    public async Task Score_UsesDashboardDayAndLastNinetyCalendarDays()
    {
        using var client = factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new("Bearer", await TestAuthHelper.RegisterAndLoginAsync(client));
        var dashboard = await client.GetFromJsonAsync<JsonElement>("/api/dashboard?month=2026-12-01");
        var today = dashboard.GetProperty("today").Deserialize<DateOnly>();
        foreach (var offset in new[] { -90, -89, 0, 1 })
        {
            var date = today.AddDays(offset);
            var create = await client.PostAsJsonAsync("/api/future-payments", new {
                categoryId=1, amount=100+offset, plannedDate=date, importanceLevel="medium", paymentMethodId=1
            });
            create.EnsureSuccessStatusCode();
            var id = (await create.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetInt32();
            (await client.PatchAsJsonAsync($"/api/future-payments/{id}/pay", new { date })).EnsureSuccessStatusCode();
        }
        var score = await client.GetFromJsonAsync<JsonElement>("/api/reports/financial-discipline-score");
        Assert.Equal(2, score.GetProperty("onTimePayments").GetInt32());
        Assert.Equal(80, score.GetProperty("score").GetInt32());
    }

    [Fact]
    public async Task Dashboard_ServesLoginAndAssetsBeforeAuthentication()
    {
        using var client = factory.CreateClient();
        var html = await client.GetStringAsync("/");
        Assert.Contains("Giriş yap", html);
        Assert.Contains("id=\"showPassword\"", html);
        foreach (var file in new[] { "panel.js", "workflow.js", "imports.js", "payments.js", "account.js", "transactions.js", "views.js", "demo.js", "notifications.js", "push.js" })
        {
            Assert.Contains($"src=\"/{file}", html);
            Assert.Contains("'use strict'", await client.GetStringAsync("/" + file));
        }
        Assert.Contains("showNotification", await client.GetStringAsync("/push-worker.js"));
        Assert.Contains("@media", await client.GetStringAsync("/panel.css"));
    }

    [Fact]
    public async Task Transactions_AreMonthlyPrivateAndEditable()
    {
        using var client = factory.CreateClient();
        const string path = "/api/dashboard/transactions?month=2028-02-01&kind=";
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync(path+"expense")).StatusCode);
        client.DefaultRequestHeaders.Authorization = new("Bearer", await TestAuthHelper.RegisterAndLoginAsync(client));
        Assert.Equal(HttpStatusCode.BadRequest, (await client.GetAsync(path+"other")).StatusCode);
        var account = await client.PostAsJsonAsync("/api/accounts", new { name="Test" });
        var accountId = (await account.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetInt32();
        var card = await client.PostAsJsonAsync("/api/cards", new { name="Kart" });
        var cardId = (await card.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetInt32();
        var purchase = new { date="2028-01-31", amount=100m, categoryId=1, place="Market",
            description="Test", paymentMethodId=3, cardId, installmentCount=3 };
        (await client.PostAsJsonAsync("/api/expenses",purchase)).EnsureSuccessStatusCode();
        (await client.PostAsJsonAsync("/api/incomes",new { date="2028-02-29", amount=200m, incomeCategoryId=1, accountId })).EnsureSuccessStatusCode();
        (await client.PostAsJsonAsync("/api/incomes",new { date="2028-03-01", amount=300m, incomeCategoryId=1 })).EnsureSuccessStatusCode();
        async Task<JsonElement[]> Read(string kind) => (await client.GetFromJsonAsync<JsonElement[]>(path+kind))!;
        const string march = "/api/dashboard?month=2028-03-01&includeTrend=false";
        var previous = (await client.GetFromJsonAsync<JsonElement>(march)).GetProperty("previousMonth");
        Assert.Equal(200m,previous.GetProperty("income").GetDecimal());
        Assert.Equal(33.33m,previous.GetProperty("expense").GetDecimal());
        Assert.Equal(33.33m,previous.GetProperty("installments").GetDecimal());
        var january = (await client.GetFromJsonAsync<JsonElement>("/api/dashboard?month=2028-02-01&includeTrend=false"))
            .GetProperty("previousMonth");
        Assert.Equal(33.34m,january.GetProperty("expense").GetDecimal());
        Assert.Equal(0m,january.GetProperty("income").GetDecimal());
        var expense = Assert.Single(await Read("expense"));
        Assert.Equal(33.33m,expense.GetProperty("monthlyAmount").GetDecimal());
        Assert.Equal(100m,expense.GetProperty("amount").GetDecimal());
        Assert.Equal("2028-02-29",expense.GetProperty("displayDate").GetString());
        Assert.Equal("Kart",expense.GetProperty("cardName").GetString());
        var income = Assert.Single(await Read("income"));
        Assert.Equal("Test",income.GetProperty("accountName").GetString());
        using var other = factory.CreateClient();
        other.DefaultRequestHeaders.Authorization = new("Bearer", await TestAuthHelper.RegisterAndLoginAsync(other));
        var empty = (await other.GetFromJsonAsync<JsonElement>(march)).GetProperty("previousMonth");
        Assert.Equal(0m,empty.GetProperty("income").GetDecimal());
        Assert.Equal(0m,empty.GetProperty("expense").GetDecimal());
        foreach (var kind in new[]{"expense","income"})
            Assert.Equal("[]",await other.GetStringAsync(path+kind));
        var expensePath = "/api/expenses/"+expense.GetProperty("id").GetInt32();
        var incomePath = "/api/incomes/"+income.GetProperty("id").GetInt32();
        (await client.PutAsJsonAsync(expensePath,new { purchase.date, amount=120m, purchase.categoryId,
            purchase.place, purchase.description, purchase.paymentMethodId, installmentCount=2, clearSource=true })).EnsureSuccessStatusCode();
        (await client.PutAsJsonAsync(incomePath,new { date="2028-02-29", amount=250m, incomeCategoryId=1, clearSource=true })).EnsureSuccessStatusCode();
        var updated = Assert.Single(await Read("expense"));
        Assert.Equal(60m,updated.GetProperty("monthlyAmount").GetDecimal());
        Assert.Equal(JsonValueKind.Null,updated.GetProperty("cardId").ValueKind);
        Assert.Equal(JsonValueKind.Null,Assert.Single(await Read("income")).GetProperty("accountId").ValueKind);
        (await client.DeleteAsync(expensePath)).EnsureSuccessStatusCode();
        (await client.DeleteAsync(incomePath)).EnsureSuccessStatusCode();
        Assert.Empty(await Read("expense"));
        Assert.Empty(await Read("income"));
    }

    [Fact]
    public async Task PaymentHistory_ShowsOnlyOwnEventsNewestFirst()
    {
        const string path = "/api/future-payments";
        const string history = path + "/history";
        using var client = factory.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized,(await client.GetAsync(history)).StatusCode);
        client.DefaultRequestHeaders.Authorization = new("Bearer", await TestAuthHelper.RegisterAndLoginAsync(client));
        var response = await client.PostAsJsonAsync(path, new {
            categoryId=1, amount=42m, plannedDate="2027-02-01", importanceLevel="medium", paymentMethodId=3
        });
        response.EnsureSuccessStatusCode();
        var id = (await client.GetFromJsonAsync<JsonElement>(path))[0].GetProperty("id").GetInt32();
        (await client.PatchAsJsonAsync($"{path}/{id}/postpone", new { newPlannedDate="2027-02-08" })).EnsureSuccessStatusCode();
        (await client.PatchAsJsonAsync($"{path}/{id}/pay", new { date="2027-02-09" })).EnsureSuccessStatusCode();
        var events = await client.GetFromJsonAsync<JsonElement>(history);
        Assert.Equal(2, events.GetArrayLength());
        Assert.Equal(id, events[0].GetProperty("futurePaymentId").GetInt32());
        Assert.Equal("paid", events[0].GetProperty("action").GetString());
        Assert.Equal("2027-02-08", events[0].GetProperty("oldPlannedDate").GetString());
        Assert.Equal("postponed", events[1].GetProperty("action").GetString());
        Assert.Equal("2027-02-08", events[1].GetProperty("newPlannedDate").GetString());
        using var other = factory.CreateClient();
        other.DefaultRequestHeaders.Authorization = new("Bearer", await TestAuthHelper.RegisterAndLoginAsync(other));
        Assert.Equal(0, (await other.GetFromJsonAsync<JsonElement>(history)).GetArrayLength());
    }

    [Fact]
    public async Task Dashboard_ScopesDataAndCountsOnlyMonthlyShares()
    {
        const string path = "/api/dashboard?month=2027-01-01";
        using var client = factory.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync(path)).StatusCode);
        client.DefaultRequestHeaders.Authorization = new("Bearer", await TestAuthHelper.RegisterAndLoginAsync(client));
        Assert.Equal(HttpStatusCode.BadRequest, (await client.GetAsync("/api/dashboard?month=2027-01-02")).StatusCode);
        var options = await client.GetFromJsonAsync<JsonElement>(path);
        var expenseCategory = options.GetProperty("expenseCategories")[0];
        var incomeCategory = options.GetProperty("incomeCategories")[0];
        Assert.False(string.IsNullOrWhiteSpace(incomeCategory.GetProperty("name").GetString()));
        Assert.Contains(options.GetProperty("paymentMethods").EnumerateArray(),
            method => method.GetProperty("id").GetInt32() == 3 && method.GetProperty("name").GetString() == "Kredi Kartı");
        (await client.PostAsJsonAsync("/api/expenses", new {
            categoryId=expenseCategory.GetProperty("id"), amount=3000m, date="2026-12-31", place="Mağaza",
            description="Test", paymentMethodId=3, installmentCount=6
        })).EnsureSuccessStatusCode();
        (await client.PostAsJsonAsync("/api/incomes", new {
            incomeCategoryId=incomeCategory.GetProperty("id"), amount=900m, date="2027-01-31", description="Test"
        })).EnsureSuccessStatusCode();
        (await client.PostAsJsonAsync("/api/future-payments", new {
            categoryId=1, amount=30m, plannedDate=DateOnly.FromDateTime(DateTime.UtcNow.AddDays(2)),
            importanceLevel="high", paymentMethodId=3
        })).EnsureSuccessStatusCode();
        var data = await client.GetFromJsonAsync<JsonElement>(path);
        Assert.Equal(900m, data.GetProperty("income").GetDecimal());
        (await client.PutAsJsonAsync("/api/savings-goals/2027-01-01", new { amount=400.01m })).EnsureSuccessStatusCode();
        data = await client.GetFromJsonAsync<JsonElement>(path);
        var compact = await client.GetFromJsonAsync<JsonElement>(path+"&includeTrend=false");
        Assert.Equal(0, compact.GetProperty("trend").GetArrayLength());
        Assert.Equal(500, compact.GetProperty("categories")[0].GetProperty("amount").GetDecimal());
        var trend = data.GetProperty("trend");
        Assert.Equal(6, trend.GetArrayLength());
        Assert.Equal(0, trend[3].GetProperty("amount").GetDecimal());
        Assert.Equal(500, trend[4].GetProperty("amount").GetDecimal());
        Assert.Equal(500, trend[5].GetProperty("amount").GetDecimal());
        Assert.Equal(400.01m, trend[5].GetProperty("savingsGoal").GetDecimal());
        Assert.Equal(JsonValueKind.Null, trend[4].GetProperty("savingsGoal").ValueKind);
        Assert.Equal(900m, trend[5].GetProperty("income").GetDecimal());
        Assert.Equal(0m, trend[4].GetProperty("income").GetDecimal());
        Assert.Equal(500, data.GetProperty("categories")[0].GetProperty("amount").GetDecimal());
        Assert.Equal(expenseCategory.GetProperty("name").GetString(), data.GetProperty("categories")[0].GetProperty("name").GetString());
        Assert.Equal(4, data.GetProperty("installments")[0].GetProperty("remaining").GetInt32());
        Assert.Equal(30, data.GetProperty("payments")[0].GetProperty("amount").GetDecimal());
        using var other = factory.CreateClient();
        other.DefaultRequestHeaders.Authorization = new("Bearer", await TestAuthHelper.RegisterAndLoginAsync(other));
        var empty = await other.GetFromJsonAsync<JsonElement>(path);
        Assert.Equal(0, empty.GetProperty("income").GetDecimal());
        Assert.Equal(JsonValueKind.Null, empty.GetProperty("payments").ValueKind);
        Assert.Equal(JsonValueKind.Null, empty.GetProperty("installments").ValueKind);
        Assert.Equal(0, empty.GetProperty("trend")[5].GetProperty("amount").GetDecimal());
        Assert.Equal(0, empty.GetProperty("trend")[5].GetProperty("income").GetDecimal());
        Assert.Equal(JsonValueKind.Null, empty.GetProperty("trend")[5].GetProperty("savingsGoal").ValueKind);
    }
}
