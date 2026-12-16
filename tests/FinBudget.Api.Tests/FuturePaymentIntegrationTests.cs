using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Npgsql;

namespace FinBudget.Api.Tests;

public class FuturePaymentIntegrationTests
{
    [Fact]
    public async Task CreateFuturePayment_WithValidData_ReturnsCreated()
    {
        await using var factory =
            new CustomWebApplicationFactory();

        var client = factory.CreateClient();

        var token =
            await TestAuthHelper.RegisterAndLoginAsync(client);

        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", token);

        var request = new
        {
            categoryId = 1,
            amount = 500,
            plannedDate = "2026-10-15",
            importanceLevel = "medium",
            paymentMethodId = 1
        };

        var response = await client.PostAsJsonAsync(
            "/api/future-payments",
            request
        );

        Assert.Equal(
            HttpStatusCode.Created,
            response.StatusCode
        );
    }

    [Fact]
    public async Task CreateFuturePayment_WithInvalidImportance_ReturnsBadRequest()
    {
        await using var factory =
            new CustomWebApplicationFactory();

        var client = factory.CreateClient();

        var token =
            await TestAuthHelper.RegisterAndLoginAsync(client);

        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", token);

        var request = new
        {
            categoryId = 1,
            amount = 500,
            plannedDate = "2026-10-15",
            importanceLevel = "urgent",
            paymentMethodId = 1
        };

        var response = await client.PostAsJsonAsync(
            "/api/future-payments",
            request
        );

        Assert.Equal(
            HttpStatusCode.BadRequest,
            response.StatusCode
        );
    }

    [Fact]
    public async Task GetFuturePayment_BelongingToAnotherUser_ReturnsNotFound()
    {
        await using var factory =
            new CustomWebApplicationFactory();

        var client = factory.CreateClient();

        // User A
        var userAToken =
            await TestAuthHelper.RegisterAndLoginAsync(client);

        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", userAToken);

        var createRequest = new
        {
            categoryId = 1,
            amount = 500,
            plannedDate = "2026-10-15",
            importanceLevel = "medium",
            paymentMethodId = 1
        };

        var createResponse = await client.PostAsJsonAsync(
            "/api/future-payments",
            createRequest
        );

        Assert.Equal(
            HttpStatusCode.Created,
            createResponse.StatusCode
        );

        var createdJson =
            await createResponse.Content.ReadFromJsonAsync<JsonElement>();

        var futurePaymentId =
            createdJson.GetProperty("id").GetInt32();

        // User B
        var userBToken =
            await TestAuthHelper.RegisterAndLoginAsync(client);

        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", userBToken);

        var response = await client.GetAsync(
            $"/api/future-payments/{futurePaymentId}"
        );

        Assert.Equal(
            HttpStatusCode.NotFound,
            response.StatusCode
        );
    }

    [Fact]
    public async Task PayFuturePayment_Twice_ReturnsBadRequestOnSecondAttempt()
    {
        await using var factory =
            new CustomWebApplicationFactory();

        var client = factory.CreateClient();

        var token =
            await TestAuthHelper.RegisterAndLoginAsync(client);

        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", token);

        var createResponse = await client.PostAsJsonAsync(
            "/api/future-payments",
            new
            {
                categoryId = 1,
                amount = 500,
                plannedDate = "2026-12-15",
                importanceLevel = "medium",
                paymentMethodId = 1
            }
        );

        Assert.Equal(HttpStatusCode.Created, createResponse.StatusCode);

        var json =
            await createResponse.Content.ReadFromJsonAsync<JsonElement>();

        var id = json.GetProperty("id").GetInt32();

        var firstResponse =
            await client.PatchAsync($"/api/future-payments/{id}/pay", null);

        var secondResponse =
            await client.PatchAsync($"/api/future-payments/{id}/pay", null);

        Assert.Equal(HttpStatusCode.OK, firstResponse.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, secondResponse.StatusCode);
    }


    [Fact]
    public async Task PayFuturePayment_ConcurrentRequests_OnlyOneSucceeds()
    {
        await using var factory =
            new CustomWebApplicationFactory();

        var client = factory.CreateClient();

        var token =
            await TestAuthHelper.RegisterAndLoginAsync(client);

        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", token);

        var createResponse = await client.PostAsJsonAsync(
            "/api/future-payments",
            new
            {
                categoryId = 1,
                amount = 500,
                plannedDate = "2026-12-15",
                importanceLevel = "medium",
                paymentMethodId = 1
            }
        );

        Assert.Equal(
            HttpStatusCode.Created,
            createResponse.StatusCode
        );

        var json =
            await createResponse.Content.ReadFromJsonAsync<JsonElement>();

        var id = json.GetProperty("id").GetInt32();

        var url = $"/api/future-payments/{id}/pay";

        var responses = await RacePaymentRequestsAsync(factory, id,
            () => client.PatchAsync(url, null),
            () => client.PatchAsync(url, null));

        Assert.Single(
            responses,
            r => r.StatusCode == HttpStatusCode.OK
        );

        Assert.Single(
            responses,
            r => r.StatusCode == HttpStatusCode.BadRequest
        );

        var getResponse = await client.GetAsync($"/api/future-payments/{id}");
        Assert.Equal(HttpStatusCode.OK, getResponse.StatusCode);
        var payment = await getResponse.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("paid", payment.GetProperty("status").GetString());
        Assert.Equal("2026-12-15", payment.GetProperty("plannedDate").GetString());

        var history = await PaymentTestDatabase.ReadHistoryAsync(factory, id);
        Assert.Equal(
            new PaymentTestDatabase.HistoryRow(
                payment.GetProperty("userId").GetInt32(),
                "paid", new DateOnly(2026, 12, 15), null, "medium"),
            Assert.Single(history));
    }

    [Fact]
    public async Task PostponeFuturePayment_AfterPayment_ReturnsBadRequest()
    {
        await using var factory =
            new CustomWebApplicationFactory();

        var client = factory.CreateClient();

        var token =
            await TestAuthHelper.RegisterAndLoginAsync(client);

        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", token);

        var plannedDate = DateOnly.FromDateTime(
            DateTime.UtcNow.AddDays(30));

        var createResponse = await client.PostAsJsonAsync(
            "/api/future-payments",
            new
            {
                categoryId = 1,
                amount = 500,
                plannedDate,
                importanceLevel = "medium",
                paymentMethodId = 1
            });

        Assert.Equal(HttpStatusCode.Created, createResponse.StatusCode);

        var json =
            await createResponse.Content.ReadFromJsonAsync<JsonElement>();

        var id = json.GetProperty("id").GetInt32();

        var payResponse =
            await client.PatchAsync($"/api/future-payments/{id}/pay", null);

        Assert.Equal(HttpStatusCode.OK, payResponse.StatusCode);

        var postponeResponse = await client.PatchAsJsonAsync(
            $"/api/future-payments/{id}/postpone",
            new
            {
                newPlannedDate = plannedDate.AddDays(7)
            });

        Assert.Equal(
            HttpStatusCode.BadRequest,
            postponeResponse.StatusCode);
    }

    [Fact]
    public async Task PayAndPostpone_ConcurrentRequests_RemainConsistent()
    {
        await using var factory =
            new CustomWebApplicationFactory();

        var client = factory.CreateClient();

        var token =
            await TestAuthHelper.RegisterAndLoginAsync(client);

        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", token);

        var plannedDate =
            DateOnly.FromDateTime(DateTime.UtcNow.AddDays(30));

        var newPlannedDate = plannedDate.AddDays(7);

        var createResponse = await client.PostAsJsonAsync(
            "/api/future-payments",
            new
            {
                categoryId = 1,
                amount = 500,
                plannedDate,
                importanceLevel = "medium",
                paymentMethodId = 1
            });

        Assert.Equal(HttpStatusCode.Created, createResponse.StatusCode);

        var json =
            await createResponse.Content.ReadFromJsonAsync<JsonElement>();

        var id = json.GetProperty("id").GetInt32();

        var responses = await RacePaymentRequestsAsync(factory, id,
            () => client.PatchAsync($"/api/future-payments/{id}/pay", null),
            () => client.PatchAsJsonAsync($"/api/future-payments/{id}/postpone", new { newPlannedDate }));
        var postponeStatus = responses[1].StatusCode;

        Assert.Equal(HttpStatusCode.OK, responses[0].StatusCode);

        Assert.Contains(
            postponeStatus,
            new[] { HttpStatusCode.OK, HttpStatusCode.BadRequest });

        var getResponse =
            await client.GetAsync($"/api/future-payments/{id}");

        Assert.Equal(HttpStatusCode.OK, getResponse.StatusCode);

        var payment =
            await getResponse.Content.ReadFromJsonAsync<JsonElement>();

        Assert.Equal("paid", payment.GetProperty("status").GetString());

        var expectedDate =
            postponeStatus == HttpStatusCode.OK
                ? newPlannedDate
                : plannedDate;

        Assert.Equal(
            expectedDate.ToString("yyyy-MM-dd"),
            payment.GetProperty("plannedDate").GetString());

        var userId = payment.GetProperty("userId").GetInt32();
        var history = await PaymentTestDatabase.ReadHistoryAsync(factory, id);
        var expectedPaid = new PaymentTestDatabase.HistoryRow(
            userId, "paid", expectedDate, null, "medium");
        if (postponeStatus == HttpStatusCode.OK)
        {
            Assert.Collection(history,
                postponed => Assert.Equal(new PaymentTestDatabase.HistoryRow(
                    userId, "postponed", plannedDate, newPlannedDate, "medium"), postponed),
                paid => Assert.Equal(expectedPaid, paid));
        }
        else
        {
            Assert.Equal(expectedPaid, Assert.Single(history));
        }
    }

    [Fact]
    public async Task PaidWithoutHistory_StillRejectsUpdateAndDeletion()
    {
        await using var factory = new CustomWebApplicationFactory();
        using var client = factory.CreateClient();
        var token = await TestAuthHelper.RegisterAndLoginAsync(client);
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        using var created = await client.PostAsJsonAsync("/api/future-payments", new
        {
            categoryId = 1, amount = 100m, plannedDate = "2027-02-01",
            importanceLevel = "medium", paymentMethodId = 1
        });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var id = (await created.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetInt32();
        // Simulate a legacy paid row that predates its audit trail.
        await using var connection = await PaymentTestDatabase.OpenAsync(factory);
        await using var seed = new NpgsqlCommand(
            "UPDATE public.future_payments SET status = 'paid' WHERE id = @id", connection);
        seed.Parameters.AddWithValue("id", id);
        Assert.Equal(1, await seed.ExecuteNonQueryAsync());

        var url = $"/api/future-payments/{id}";
        using var update = await client.PutAsJsonAsync(url, new
        {
            categoryId = 1, amount = 200m, importanceLevel = "high", paymentMethodId = 1
        });
        Assert.Equal(HttpStatusCode.Conflict, update.StatusCode);
        using var deletion = await client.DeleteAsync(url);
        Assert.Equal(HttpStatusCode.Conflict, deletion.StatusCode);
        var payment = await client.GetFromJsonAsync<JsonElement>(url);
        Assert.Equal(100m, payment.GetProperty("amount").GetDecimal());
        Assert.Equal("paid", payment.GetProperty("status").GetString());
        Assert.Empty(await PaymentTestDatabase.ReadHistoryAsync(factory, id));
    }

    private static async Task<HttpResponseMessage[]> RacePaymentRequestsAsync(
        CustomWebApplicationFactory factory, int id,
        Func<Task<HttpResponseMessage>> first, Func<Task<HttpResponseMessage>> second)
    {
        await using var blocker = await PaymentTestDatabase.OpenAsync(factory);
        await using var observer = await PaymentTestDatabase.OpenAsync(factory);
        Task<HttpResponseMessage[]> responsesTask;
        bool bothBlocked;
        await using (var transaction = await blocker.BeginTransactionAsync())
        {
            await using var lockPayment = new NpgsqlCommand("""
                SELECT id FROM public.future_payments WHERE id = @id FOR UPDATE;
                """, blocker, transaction);
            lockPayment.Parameters.AddWithValue("id", id);
            Assert.Equal(id, Assert.IsType<int>(await lockPayment.ExecuteScalarAsync()));

            responsesTask = Task.WhenAll(first(), second());
            bothBlocked = await PaymentTestDatabase.WaitForPaymentLockWaitersAsync(
                observer, blocker.ProcessID, expectedCount: 2);
        }

        var responses = await responsesTask;
        Assert.True(bothBlocked, "Both payment requests must wait for the payment row before it is released.");
        return responses;
    }
}
