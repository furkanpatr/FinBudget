using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace FinBudget.Api.Tests;

public class CreateRequestTests
{
    [Theory]
    [InlineData("/api/incomes")]
    [InlineData("/api/expenses")]
    [InlineData("/api/future-payments")]
    [InlineData("/api/recurring-payments")]
    public async Task RetryIsAtomicAndScopedToOwner(string path)
    {
        await using var factory = new CustomWebApplicationFactory();
        using var client = factory.CreateClient();
        using var other = factory.CreateClient();
        var key = Guid.NewGuid().ToString();
        foreach (var user in new[] { client, other })
        {
            user.DefaultRequestHeaders.Authorization = new("Bearer", await TestAuthHelper.RegisterAndLoginAsync(user));
            user.DefaultRequestHeaders.Add("Idempotency-Key", key);
        }

        const string date = "2026-12-19";
        object Payload(decimal amount) => path switch
        {
            "/api/incomes" => new { amount, date, incomeCategoryId = 1 },
            "/api/recurring-payments" => new { amount, nextDueDate = "9998-12-31", categoryId = 1,
                paymentMethodId = 1, importanceLevel = "medium", name = "Test", frequency = "monthly", automatic = true },
            "/api/expenses" => new { amount, date, categoryId = 1, place = "Test", description = "", paymentMethodId = 1 },
            _ => new { amount, plannedDate = date, categoryId = 1, paymentMethodId = 1, importanceLevel = "medium" }
        };
        async Task<int> Post(HttpClient user)
        {
            using var response = await user.PostAsJsonAsync(path, Payload(12.34m));
            Assert.Equal(HttpStatusCode.Created, response.StatusCode);
            var id = (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetInt32();
            Assert.Equal($"{path}/{id}", response.Headers.Location?.ToString());
            return id;
        }

        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync(path, Payload(12.345m))).StatusCode);
        var ids = await Task.WhenAll(Post(client), Post(client));
        Assert.Equal(ids[0], ids[1]);
        Assert.Equal(ids[0], await Post(client));
        Assert.Equal(HttpStatusCode.Conflict, (await client.PostAsJsonAsync(path, Payload(12m))).StatusCode);
        Assert.NotEqual(ids[0], await Post(other));

        client.DefaultRequestHeaders.Remove("Idempotency-Key");
        client.DefaultRequestHeaders.Add("Idempotency-Key", "invalid");
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync(path, Payload(12.34m))).StatusCode);
        client.DefaultRequestHeaders.Remove("Idempotency-Key");
        client.DefaultRequestHeaders.Add("Idempotency-Key", Guid.NewGuid().ToString());
        Assert.NotEqual(ids[0], await Post(client));
    }
}
