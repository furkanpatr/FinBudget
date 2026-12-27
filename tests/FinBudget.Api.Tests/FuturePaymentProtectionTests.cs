using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;

namespace FinBudget.Api.Tests;

public class FuturePaymentProtectionTests
{
    [Fact]
    public async Task Pay_StalePlanDoesNotWrite_RefreshRecordsExactAmountOnce()
    {
        await using var factory = new CustomWebApplicationFactory();
        using var client = factory.CreateClient();
        await AuthorizeAsync(client);
        var plannedDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(30));
        var id = await CreatePaymentAsync(client, plannedDate);
        var url = $"/api/future-payments/{id}";
        var original = await GetPaymentAsync(client, id);
        (await client.PutAsJsonAsync(url, UpdateRequest(500.01m, "medium"))).EnsureSuccessStatusCode();
        var current = await GetPaymentAsync(client, id);

        async Task<HttpStatusCode> Pay(object expectedPlan) =>
            (await client.PatchAsJsonAsync(url + "/pay", new { expectedPlan })).StatusCode;
        Task<JsonElement[]> Expenses() => client.GetFromJsonAsync<JsonElement[]>("/api/expenses")!;

        Assert.Equal(HttpStatusCode.Conflict, await Pay(original));
        Assert.Equal(HttpStatusCode.Conflict, await Pay(new {
            amount = 500.011m, categoryId = 1, paymentMethodId = 1, plannedDate
        }));
        Assert.Empty(await Expenses());
        Assert.Empty(await PaymentTestDatabase.ReadHistoryAsync(factory, id));
        AssertPayment(await GetPaymentAsync(client, id), current, "pending", plannedDate, 500.01m, "medium");

        Assert.Equal(HttpStatusCode.OK, await Pay(current));
        Assert.Equal(HttpStatusCode.BadRequest, await Pay(current));
        Assert.Equal(500.01m, Assert.Single(await Expenses()).GetProperty("amount").GetDecimal());
        Assert.Single(await PaymentTestDatabase.ReadHistoryAsync(factory, id));
    }

    [Fact]
    public async Task PaidFuturePayment_CannotBeUpdatedOrDeleted()
    {
        await using var factory = new CustomWebApplicationFactory();
        using var client = factory.CreateClient();
        await AuthorizeAsync(client);

        var plannedDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(30));
        var id = await CreatePaymentAsync(client, plannedDate);
        Assert.Equal(HttpStatusCode.OK,
            (await client.PatchAsync($"/api/future-payments/{id}/pay", null)).StatusCode);

        var before = await GetPaymentAsync(client, id);
        var historyBefore = await PaymentTestDatabase.ReadHistoryAsync(factory, id);

        Assert.Equal(HttpStatusCode.Conflict,
            (await client.PutAsJsonAsync($"/api/future-payments/{id}", UpdateRequest(750, "high"))).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict,
            (await client.DeleteAsync($"/api/future-payments/{id}")).StatusCode);

        AssertPayment(await GetPaymentAsync(client, id), before, "paid", plannedDate, 500m, "medium");
        Assert.Equal(historyBefore, await PaymentTestDatabase.ReadHistoryAsync(factory, id));
        Assert.Single(historyBefore);
    }

    [Fact]
    public async Task PostponedPendingFuturePayment_CannotBeUpdatedOrDeleted_ButCanBePostponedAgainAndPaid()
    {
        await using var factory = new CustomWebApplicationFactory();
        using var client = factory.CreateClient();
        await AuthorizeAsync(client);

        var originalDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(30));
        var firstDate = originalDate.AddDays(7);
        var secondDate = firstDate.AddDays(7);
        var id = await CreatePaymentAsync(client, originalDate);
        Assert.Equal(HttpStatusCode.OK, (await PostponeAsync(client, id, firstDate)).StatusCode);

        var before = await GetPaymentAsync(client, id);
        var historyBefore = await PaymentTestDatabase.ReadHistoryAsync(factory, id);
        Assert.Single(historyBefore);

        Assert.Equal(HttpStatusCode.Conflict,
            (await client.PutAsJsonAsync($"/api/future-payments/{id}", UpdateRequest(750, "high"))).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict,
            (await client.DeleteAsync($"/api/future-payments/{id}")).StatusCode);

        AssertPayment(await GetPaymentAsync(client, id), before, "pending", firstDate, 500m, "medium");
        Assert.Equal(historyBefore, await PaymentTestDatabase.ReadHistoryAsync(factory, id));

        Assert.Equal(HttpStatusCode.OK, (await PostponeAsync(client, id, secondDate)).StatusCode);
        Assert.Equal(HttpStatusCode.OK,
            (await client.PatchAsync($"/api/future-payments/{id}/pay", null)).StatusCode);

        var after = await GetPaymentAsync(client, id);
        AssertPayment(after, before, "paid", secondDate, 500m, "medium");
        Assert.Collection(await PaymentTestDatabase.ReadHistoryAsync(factory, id),
            first => Assert.Equal(new PaymentTestDatabase.HistoryRow(
                before.GetProperty("userId").GetInt32(), "postponed", originalDate, firstDate, "medium"), first),
            second => Assert.Equal(new PaymentTestDatabase.HistoryRow(
                before.GetProperty("userId").GetInt32(), "postponed", firstDate, secondDate, "medium"), second),
            paid => Assert.Equal(new PaymentTestDatabase.HistoryRow(
                before.GetProperty("userId").GetInt32(), "paid", secondDate, null, "medium"), paid));
    }

    [Theory]
    [InlineData("pending", true)]
    [InlineData("paid", true)]
    [InlineData("postponed", true)]
    [InlineData("pending", false)]
    public async Task NonOwner_CannotDiscoverOrMutatePayment(string state, bool authenticated)
    {
        await using var factory = new CustomWebApplicationFactory();
        using var owner = factory.CreateClient();
        using var other = factory.CreateClient();
        await AuthorizeAsync(owner);
        if (authenticated)
            await AuthorizeAsync(other);

        var plannedDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(30));
        var id = await CreatePaymentAsync(owner, plannedDate);
        var url = $"/api/future-payments/{id}";
        if (state == "paid")
            Assert.Equal(HttpStatusCode.OK, (await owner.PatchAsync($"{url}/pay", null)).StatusCode);
        if (state == "postponed")
            Assert.Equal(HttpStatusCode.OK, (await PostponeAsync(owner, id, plannedDate.AddDays(1))).StatusCode);

        var before = await GetPaymentAsync(owner, id);
        var history = await PaymentTestDatabase.ReadHistoryAsync(factory, id);
        var expected = authenticated ? HttpStatusCode.NotFound : HttpStatusCode.Unauthorized;
        using var update = await other.PutAsJsonAsync(url, UpdateRequest(750, "high"));
        using var deletion = await other.DeleteAsync(url);
        Assert.Equal(expected, update.StatusCode);
        Assert.Equal(expected, deletion.StatusCode);
        Assert.Equal(before.GetRawText(), (await GetPaymentAsync(owner, id)).GetRawText());
        Assert.Equal(history, await PaymentTestDatabase.ReadHistoryAsync(factory, id));
    }

    [Fact]
    public async Task HistoryFreePendingFuturePayment_CanBeUpdatedThenDeleted()
    {
        await using var factory = new CustomWebApplicationFactory();
        using var client = factory.CreateClient();
        await AuthorizeAsync(client);

        var plannedDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(30));
        var id = await CreatePaymentAsync(client, plannedDate);
        Assert.Empty(await PaymentTestDatabase.ReadHistoryAsync(factory, id));

        Assert.Equal(HttpStatusCode.OK,
            (await client.PutAsJsonAsync($"/api/future-payments/{id}", UpdateRequest(750, "high"))).StatusCode);
        var updated = await GetPaymentAsync(client, id);
        Assert.Equal(1, updated.GetProperty("categoryId").GetInt32());
        Assert.Equal(750m, updated.GetProperty("amount").GetDecimal());
        Assert.Equal("pending", updated.GetProperty("status").GetString());
        Assert.Equal("high", updated.GetProperty("importanceLevel").GetString());
        Assert.Equal(1, updated.GetProperty("paymentMethodId").GetInt32());
        Assert.Equal(plannedDate.ToString("yyyy-MM-dd"), updated.GetProperty("plannedDate").GetString());
        Assert.Empty(await PaymentTestDatabase.ReadHistoryAsync(factory, id));

        Assert.Equal(HttpStatusCode.OK,
            (await client.DeleteAsync($"/api/future-payments/{id}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound,
            (await client.GetAsync($"/api/future-payments/{id}")).StatusCode);
        Assert.Empty(await PaymentTestDatabase.ReadHistoryAsync(factory, id));
    }

    private static async Task AuthorizeAsync(HttpClient client)
    {
        var token = await TestAuthHelper.RegisterAndLoginAsync(client);
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
    }

    private static async Task<int> CreatePaymentAsync(HttpClient client, DateOnly plannedDate)
    {
        var response = await client.PostAsJsonAsync("/api/future-payments", new
        {
            categoryId = 1,
            amount = 500,
            plannedDate,
            importanceLevel = "medium",
            paymentMethodId = 1
        });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var json = await response.Content.ReadFromJsonAsync<JsonElement>();
        return json.GetProperty("id").GetInt32();
    }

    private static object UpdateRequest(decimal amount, string importanceLevel) => new
    {
        categoryId = 1,
        amount,
        importanceLevel,
        paymentMethodId = 1
    };

    private static Task<HttpResponseMessage> PostponeAsync(
        HttpClient client, int id, DateOnly newPlannedDate) =>
        client.PatchAsJsonAsync($"/api/future-payments/{id}/postpone", new { newPlannedDate });

    private static async Task<JsonElement> GetPaymentAsync(HttpClient client, int id)
    {
        var response = await client.GetAsync($"/api/future-payments/{id}");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).Clone();
    }

    private static void AssertPayment(
        JsonElement actual, JsonElement expected, string status,
        DateOnly plannedDate, decimal amount, string importanceLevel)
    {
        Assert.Equal(expected.GetProperty("id").GetInt32(), actual.GetProperty("id").GetInt32());
        Assert.Equal(expected.GetProperty("userId").GetInt32(), actual.GetProperty("userId").GetInt32());
        Assert.Equal(1, actual.GetProperty("categoryId").GetInt32());
        Assert.Equal(amount, actual.GetProperty("amount").GetDecimal());
        Assert.Equal(plannedDate.ToString("yyyy-MM-dd"), actual.GetProperty("plannedDate").GetString());
        Assert.Equal(status, actual.GetProperty("status").GetString());
        Assert.Equal(importanceLevel, actual.GetProperty("importanceLevel").GetString());
        Assert.Equal(1, actual.GetProperty("paymentMethodId").GetInt32());
    }
}
