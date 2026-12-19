using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;

namespace FinBudget.Api.Tests;

public class ListPageTests
{
    [Fact]
    public async Task PagingRespectsFiltersAndPreservesOriginalOrder()
    {
        await using var factory = new CustomWebApplicationFactory();
        using var client = factory.CreateClient();
        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", await TestAuthHelper.RegisterAndLoginAsync(client));
        var date = DateOnly.FromDateTime(DateTime.Today.AddDays(-1));
        foreach (var amount in new[] { 10m, 10.01m, 11m })
        {
            (await client.PostAsJsonAsync("/api/expenses", new {
                categoryId = 1, amount, date, place = "Test", paymentMethodId = 1
            })).EnsureSuccessStatusCode();
            (await client.PostAsJsonAsync("/api/incomes", new {
                incomeCategoryId = 1, amount, date
            })).EnsureSuccessStatusCode();
            (await client.PostAsJsonAsync("/api/future-payments", new {
                categoryId = 1, amount, plannedDate = date.AddDays(10), importanceLevel = "medium", paymentMethodId = 1
            })).EnsureSuccessStatusCode();
        }

        async Task<JsonElement[]> Get(string path) =>
            (await client.GetFromJsonAsync<JsonElement[]>("/api/" + path))!;
        foreach (var path in new[] { "incomes", "expenses", "future-payments" })
        {
            var original = await Get(path);
            Assert.Equal(3, original.Length);
            var first = await Get(path + "?limit=2");
            var last = await Get(path + "?limit=2&offset=2");
            Assert.Equal(2, first.Length);
            Assert.Single(last);
            Assert.Equal(original.Select(x => x.GetProperty("id").GetInt32()),
                first.Concat(last).Select(x => x.GetProperty("id").GetInt32()));
            Assert.Empty(await Get(path + "?limit=1&offset=3"));
        }
        Assert.Empty(await Get("future-payments?status=paid"));
        Assert.Equal(3, (await Get("future-payments?status=pending")).Length);
        Assert.Empty(await Get("future-payments/history?limit=1"));
        Assert.Equal(10.01m, Assert.Single(await Get("expenses?amount=10.01")).GetProperty("amount").GetDecimal());
        foreach (var path in new[] { "incomes?limit=0", "expenses?limit=201", "expenses?amount=10.001",
            "future-payments?status=invalid", "future-payments/history?limit=2&offset=-1", "expenses?offset=2" })
            Assert.Equal(HttpStatusCode.BadRequest, (await client.GetAsync("/api/" + path)).StatusCode);
    }
}
