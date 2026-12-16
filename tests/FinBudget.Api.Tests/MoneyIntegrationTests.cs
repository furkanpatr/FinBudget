using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using FinBudget.Api.Models;
using Npgsql;

namespace FinBudget.Api.Tests;

public class MoneyIntegrationTests
{
    [Theory]
    [InlineData("incomes")]
    [InlineData("expenses")]
    [InlineData("budget-limits")]
    [InlineData("future-payments")]
    [InlineData("recurring-payments")]
    public async Task CreateAndUpdate_RequireAmountsRepresentableAsMoney(string resource)
    {
        await using var factory = new CustomWebApplicationFactory();
        using var client = factory.CreateClient();
        var token = await TestAuthHelper.RegisterAndLoginAsync(client);
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);

        var url = $"/api/{resource}";
        var table = resource.Replace('-', '_');
        var firstPeriod = new DateOnly(2026, 1, 1);
        var cases = new (decimal Amount, bool Valid)[]
        {
            (0m, false),
            (-1m, false),
            (0.004m, false),
            (1.005m, false),
            (0.01m, true),
            (1.230m, true),
            (99999999.99m, true),
            (100000000m, false)
        };

        using var seed = await client.PostAsJsonAsync(url, CreateRequest(resource, 42.37m, firstPeriod));
        Assert.Equal(HttpStatusCode.Created, seed.StatusCode);
        var seedId = await ReadIdAsync(seed);
        var updateUrl = $"{url}/{seedId}";

        await using var connection = await PaymentTestDatabase.OpenAsync(factory);
        await using var ownerCommand = new NpgsqlCommand(
            $"SELECT user_id FROM public.{table} WHERE id = @id;", connection);
        ownerCommand.Parameters.AddWithValue("id", seedId);
        var userId = Assert.IsType<int>(await ownerCommand.ExecuteScalarAsync());

        // A decimal literal in C# would already have lost these trailing digits.
        var original = await ReadRowsAsync(connection, table, userId);
        var raw = JsonSerializer.Serialize(CreateRequest(resource, 42.37m, firstPeriod.AddMonths(20)),
            JsonSerializerOptions.Web).Replace("42.37", "42.370000000000000000000000000001");
        using var imprecise = await client.PostAsync(url,
            new StringContent(raw, System.Text.Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.BadRequest, imprecise.StatusCode);
        Assert.Equal(original, await ReadRowsAsync(connection, table, userId));

        for (var index = 0; index < cases.Length; index++)
        {
            var (amount, valid) = cases[index];
            // Each budget POST has a free month and each PUT can move the seed to another free month.
            var postDate = firstPeriod.AddMonths(2 * index + 1);
            var putDate = postDate.AddMonths(1);
            var beforePost = await ReadRowsAsync(connection, table, userId);

            using var post = await client.PostAsJsonAsync(url, CreateRequest(resource, amount, postDate));
            AssertStatus(valid ? HttpStatusCode.Created : HttpStatusCode.BadRequest, post, amount);
            var afterPost = await ReadRowsAsync(connection, table, userId);
            if (valid)
            {
                var createdId = await ReadIdAsync(post);
                var created = Assert.Single(afterPost, row => row.Id == createdId);
                Assert.Equal(amount, created.Amount);
                Assert.Equal(beforePost, afterPost.Where(row => row.Id != createdId).ToArray());
            }
            else
            {
                Assert.Equal(beforePost, afterPost);
            }

            var update = resource == "future-payments"
                ? new FuturePaymentUpdateRequest(1, amount, "high", 1)
                : CreateRequest(resource, amount, putDate);
            using var put = await client.PutAsJsonAsync(updateUrl, update);
            AssertStatus(valid ? HttpStatusCode.OK : HttpStatusCode.BadRequest, put, amount);
            var afterPut = await ReadRowsAsync(connection, table, userId);
            if (valid)
            {
                var updated = Assert.Single(afterPut, row => row.Id == seedId);
                Assert.Equal(amount, updated.Amount);
                Assert.Equal(
                    afterPost.Where(row => row.Id != seedId).ToArray(),
                    afterPut.Where(row => row.Id != seedId).ToArray());
            }
            else
            {
                Assert.Equal(afterPost, afterPut);
            }
        }
    }

    private static object CreateRequest(string resource, decimal amount, DateOnly date) =>
        resource switch
        {
            "incomes" => new IncomeRequest(1, amount, date, "Money test"),
            "expenses" => new ExpenseRequest(1, amount, date, "Store", "Money test", 1),
            "budget-limits" => new BudgetLimitRequest(1, amount, date),
            "future-payments" => new FuturePaymentRequest(1, amount, date, "medium", 1),
            "recurring-payments" => new RecurringPaymentRequest(
                1, 1, "Money test", amount, "monthly", date, "medium", "Money test"),
            _ => throw new ArgumentOutOfRangeException(nameof(resource))
        };

    private static void AssertStatus(HttpStatusCode expected, HttpResponseMessage response, decimal amount)
    {
        Assert.True(response.StatusCode == expected,
            $"{response.RequestMessage?.Method} {response.RequestMessage?.RequestUri} with {amount}: " +
            $"expected {expected}, received {response.StatusCode}.");
    }

    private static async Task<int> ReadIdAsync(HttpResponseMessage response)
    {
        var json = await response.Content.ReadFromJsonAsync<JsonElement>();
        return json.GetProperty("id").GetInt32();
    }

    private sealed record StoredRow(int Id, decimal Amount, string Contents);

    private static async Task<StoredRow[]> ReadRowsAsync(NpgsqlConnection connection, string table, int userId)
    {
        await using var command = new NpgsqlCommand($"""
            SELECT entry.id, entry.amount, to_jsonb(entry)::text
            FROM public.{table} AS entry
            WHERE entry.user_id = @userId
            ORDER BY entry.id;
            """, connection);
        command.Parameters.AddWithValue("userId", userId);

        var rows = new List<StoredRow>();
        await using var reader = await command.ExecuteReaderAsync();
        while (await reader.ReadAsync())
            rows.Add(new StoredRow(reader.GetInt32(0), reader.GetDecimal(1), reader.GetString(2)));

        return rows.ToArray();
    }
}
