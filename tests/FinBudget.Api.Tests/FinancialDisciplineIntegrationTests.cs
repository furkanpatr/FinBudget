using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;

namespace FinBudget.Api.Tests;

public class FinancialDisciplineIntegrationTests
{
    [Fact]
    public async Task FinancialDisciplineScore_WithNoData_ReturnsInsufficientData()
    {
        await using var factory =
            new CustomWebApplicationFactory();

        var client = factory.CreateClient();

        var token =
            await TestAuthHelper.RegisterAndLoginAsync(client);

        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", token);

        var response = await client.GetAsync(
            "/api/reports/financial-discipline-score"
        );

        Assert.Equal(
            HttpStatusCode.OK,
            response.StatusCode
        );

        var json =
            await response.Content.ReadFromJsonAsync<JsonElement>();

        Assert.Equal(
            "Financial discipline score için yeterli veri yok",
            json.GetProperty("message").GetString()
        );
    }

    [Fact]
    public async Task FinancialDisciplineScore_WithHighOverduePayment_Returns55()
    {
        await using var factory =
            new CustomWebApplicationFactory();

        var client = factory.CreateClient();

        var token =
            await TestAuthHelper.RegisterAndLoginAsync(client);

        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", token);

        var futurePaymentRequest = new
        {
            categoryId = 1,
            amount = 500,
            plannedDate = DateOnly.FromDateTime(DateTime.Today.AddDays(-1)),
            importanceLevel = "high",
            paymentMethodId = 1
        };

        var createResponse = await client.PostAsJsonAsync(
            "/api/future-payments",
            futurePaymentRequest
        );

        Assert.Equal(
            HttpStatusCode.Created,
            createResponse.StatusCode
        );

        var scoreResponse = await client.GetAsync(
            "/api/reports/financial-discipline-score"
        );

        Assert.Equal(
            HttpStatusCode.OK,
            scoreResponse.StatusCode
        );

        var json =
            await scoreResponse.Content.ReadFromJsonAsync<JsonElement>();

        Assert.Equal(55, json.GetProperty("score").GetInt32());
        var effect = Assert.Single(json.GetProperty("effects").EnumerateArray());
        Assert.Equal("overdue", effect.GetProperty("kind").GetString());
        Assert.Equal(-15, effect.GetProperty("points").GetInt32());
        Assert.Equal(1, json.GetProperty("overduePayments").GetInt32());
    }

    [Fact]
    public async Task FinancialDisciplineScore_AfterPayingHighOverduePayment_Returns60()
    {
        await using var factory =
            new CustomWebApplicationFactory();

        var client = factory.CreateClient();

        var token =
            await TestAuthHelper.RegisterAndLoginAsync(client);

        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", token);

        var futurePaymentRequest = new
        {
            categoryId = 1,
            amount = 500,
            plannedDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-1)),
            importanceLevel = "high",
            paymentMethodId = 1
        };

        var createResponse = await client.PostAsJsonAsync(
            "/api/future-payments",
            futurePaymentRequest
        );

        Assert.Equal(
            HttpStatusCode.Created,
            createResponse.StatusCode
        );

        var createJson =
            await createResponse.Content.ReadFromJsonAsync<JsonElement>();

        var futurePaymentId =
            createJson.GetProperty("id").GetInt32();

        var payResponse = await client.PatchAsync(
            $"/api/future-payments/{futurePaymentId}/pay",
            null
        );

        Assert.Equal(
            HttpStatusCode.OK,
            payResponse.StatusCode
        );

        var scoreResponse = await client.GetAsync(
            "/api/reports/financial-discipline-score"
        );

        var json =
            await scoreResponse.Content.ReadFromJsonAsync<JsonElement>();

        Assert.Equal(60, json.GetProperty("score").GetInt32());
        var effect = Assert.Single(json.GetProperty("effects").EnumerateArray());
        Assert.Equal("late", effect.GetProperty("kind").GetString());
        Assert.Equal(-10, effect.GetProperty("points").GetInt32());
        Assert.Equal(1, json.GetProperty("latePayments").GetInt32());
        Assert.Equal(0, json.GetProperty("overduePayments").GetInt32());
    }

    [Fact]
    public async Task UndoLatestPostponement_RejectsStaleForeignAndPaid_AndUsesActualPaymentDate()
    {
        await using var factory = new CustomWebApplicationFactory();
        var client = factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer",
            await TestAuthHelper.RegisterAndLoginAsync(client));
        var due = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-3));
        var created = await client.PostAsJsonAsync("/api/future-payments", new {
            categoryId = 1, amount = 123.45m, plannedDate = due, importanceLevel = "medium", paymentMethodId = 1
        });
        var id = (await created.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetInt32();
        var path = $"/api/future-payments/{id}";
        const string score = "/api/reports/financial-discipline-score";
        async Task<string> Postpone(int days)
        {
            (await client.PatchAsJsonAsync(path + "/postpone", new { newPlannedDate = due.AddDays(days) })).EnsureSuccessStatusCode();
            var effects = (await client.GetFromJsonAsync<JsonElement>(score)).GetProperty("effects");
            var latest = effects.EnumerateArray().Single(e => e.GetProperty("correctablePlanId").ValueKind == JsonValueKind.Number);
            Assert.Equal(id, latest.GetProperty("correctablePlanId").GetInt32());
            return path + "/undo-postpone/" + latest.GetProperty("key").GetString()![1..];
        }
        var first = await Postpone(6);
        var second = await Postpone(8);
        var other = factory.CreateClient();
        other.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer",
            await TestAuthHelper.RegisterAndLoginAsync(other));
        Assert.Equal(HttpStatusCode.NotFound, (await other.PatchAsync(second, null)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await client.PatchAsync(first, null)).StatusCode);
        var results = await Task.WhenAll(client.PatchAsync(second, null), client.PatchAsync(second, null));
        Assert.Single(results, r => r.IsSuccessStatusCode);
        Assert.Single(results, r => r.StatusCode == HttpStatusCode.Conflict);
        (await client.PatchAsync(first, null)).EnsureSuccessStatusCode();
        var history = await client.GetFromJsonAsync<JsonElement>("/api/future-payments/history");
        Assert.Equal(4, history.GetArrayLength());
        Assert.Equal(2, history.EnumerateArray().Count(h => h.GetProperty("action").GetString() == "reversed"));
        Assert.Equal(60, (await client.GetFromJsonAsync<JsonElement>(score)).GetProperty("score").GetInt32());
        (await client.PatchAsJsonAsync(path + "/pay", new { date = due })).EnsureSuccessStatusCode();
        Assert.Equal(75, (await client.GetFromJsonAsync<JsonElement>(score)).GetProperty("score").GetInt32());
        Assert.Equal(HttpStatusCode.Conflict, (await client.PatchAsync(first, null)).StatusCode);
    }

    [Fact]
    public async Task FinancialDisciplineScore_AfterPostponingMediumPayment_Returns66()
    {
        await using var factory =
            new CustomWebApplicationFactory();

        var client = factory.CreateClient();

        var token =
            await TestAuthHelper.RegisterAndLoginAsync(client);

        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", token);

        var plannedDate =
            DateOnly.FromDateTime(DateTime.Today.AddDays(5));

        var createRequest = new
        {
            categoryId = 1,
            amount = 500,
            plannedDate,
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

        var createJson =
            await createResponse.Content.ReadFromJsonAsync<JsonElement>();

        var futurePaymentId =
            createJson.GetProperty("id").GetInt32();

        var postponeRequest = new
        {
            newPlannedDate = plannedDate.AddDays(5)
        };

        var postponeResponse = await client.PatchAsJsonAsync(
            $"/api/future-payments/{futurePaymentId}/postpone",
            postponeRequest
        );

        Assert.Equal(
            HttpStatusCode.OK,
            postponeResponse.StatusCode
        );

        var scoreResponse = await client.GetAsync(
            "/api/reports/financial-discipline-score"
        );

        var json =
            await scoreResponse.Content.ReadFromJsonAsync<JsonElement>();

        Assert.Equal(66, json.GetProperty("score").GetInt32());
        Assert.Equal(1, json.GetProperty("postponements").GetInt32());
    }

    [Fact]
    public async Task FinancialDisciplineScore_WhenScoreWouldBeNegative_Returns0()
    {
        await using var factory =
            new CustomWebApplicationFactory();

        var client = factory.CreateClient();

        var token =
            await TestAuthHelper.RegisterAndLoginAsync(client);

        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", token);

        for (var i = 0; i < 5; i++)
        {
            var request = new
            {
                categoryId = 1,
                amount = 500,
                plannedDate = DateOnly.FromDateTime(DateTime.Today.AddDays(-1)),
                importanceLevel = "high",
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

        var scoreResponse = await client.GetAsync(
            "/api/reports/financial-discipline-score"
        );

        var json =
            await scoreResponse.Content.ReadFromJsonAsync<JsonElement>();

        Assert.Equal(0, json.GetProperty("score").GetInt32());
        Assert.Equal(5, json.GetProperty("overduePayments").GetInt32());
    }

    [Fact]
    public async Task FinancialDisciplineScore_WhenScoreWouldExceed100_Returns100()
    {
        await using var factory =
            new CustomWebApplicationFactory();

        var client = factory.CreateClient();

        var token =
            await TestAuthHelper.RegisterAndLoginAsync(client);

        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", token);

        // Keep all four payments on their due date, even when CI uses UTC
        // or the test crosses midnight in Istanbul.
        var paymentDay = DateOnly.FromDateTime(
            TimeZoneInfo.ConvertTimeBySystemTimeZoneId(DateTime.UtcNow, "Europe/Istanbul")).AddDays(-1);
        for (var i = 0; i < 4; i++)
        {
            var request = new
            {
                categoryId = 1,
                amount = 500,
                plannedDate = paymentDay,
                importanceLevel = "high",
                paymentMethodId = 1
            };

            var createResponse = await client.PostAsJsonAsync(
                "/api/future-payments",
                request
            );

            Assert.Equal(
                HttpStatusCode.Created,
                createResponse.StatusCode
            );

            var createJson =
                await createResponse.Content.ReadFromJsonAsync<JsonElement>();

            var futurePaymentId =
                createJson.GetProperty("id").GetInt32();

            var payResponse = await client.PatchAsJsonAsync(
                $"/api/future-payments/{futurePaymentId}/pay",
                new { date = paymentDay }
            );

            Assert.Equal(
                HttpStatusCode.OK,
                payResponse.StatusCode
            );
        }

        var scoreResponse = await client.GetAsync(
            "/api/reports/financial-discipline-score"
        );

        var json =
            await scoreResponse.Content.ReadFromJsonAsync<JsonElement>();

        Assert.Equal(100, json.GetProperty("score").GetInt32());
        Assert.Equal(4, json.GetProperty("onTimePayments").GetInt32());
        Assert.Equal(102, json.GetProperty("rawScore").GetInt32());
        Assert.Equal(32, json.GetProperty("effects").EnumerateArray().Sum(e => e.GetProperty("points").GetInt32()));
    }

    [Fact]
    public async Task PayFuturePayment_BelongingToAnotherUser_ReturnsNotFound()
    {
        await using var factory =
            new CustomWebApplicationFactory();

        var client = factory.CreateClient();

        var userAToken =
            await TestAuthHelper.RegisterAndLoginAsync(client);

        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", userAToken);

        var createRequest = new
        {
            categoryId = 1,
            amount = 500,
            plannedDate = DateOnly.FromDateTime(DateTime.Today.AddDays(5)),
            importanceLevel = "medium",
            paymentMethodId = 1
        };

        var createResponse = await client.PostAsJsonAsync(
            "/api/future-payments",
            createRequest
        );

        var createJson =
            await createResponse.Content.ReadFromJsonAsync<JsonElement>();

        var futurePaymentId =
            createJson.GetProperty("id").GetInt32();

        var userBToken =
            await TestAuthHelper.RegisterAndLoginAsync(client);

        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", userBToken);

        var response = await client.PatchAsync(
            $"/api/future-payments/{futurePaymentId}/pay",
            null
        );

        Assert.Equal(
            HttpStatusCode.NotFound,
            response.StatusCode
        );
    }

    [Fact]
    public async Task PostponeFuturePayment_BelongingToAnotherUser_ReturnsNotFound()
    {
        await using var factory =
            new CustomWebApplicationFactory();

        var client = factory.CreateClient();

        var userAToken =
            await TestAuthHelper.RegisterAndLoginAsync(client);

        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", userAToken);

        var plannedDate =
            DateOnly.FromDateTime(DateTime.Today.AddDays(5));

        var createRequest = new
        {
            categoryId = 1,
            amount = 500,
            plannedDate,
            importanceLevel = "medium",
            paymentMethodId = 1
        };

        var createResponse = await client.PostAsJsonAsync(
            "/api/future-payments",
            createRequest
        );

        var createJson =
            await createResponse.Content.ReadFromJsonAsync<JsonElement>();

        var futurePaymentId =
            createJson.GetProperty("id").GetInt32();

        var userBToken =
            await TestAuthHelper.RegisterAndLoginAsync(client);

        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", userBToken);

        var postponeRequest = new
        {
            newPlannedDate = plannedDate.AddDays(5)
        };

        var response = await client.PatchAsJsonAsync(
            $"/api/future-payments/{futurePaymentId}/postpone",
            postponeRequest
        );

        Assert.Equal(
            HttpStatusCode.NotFound,
            response.StatusCode
        );
    }

    [Fact]
    public async Task DeleteFuturePayment_BelongingToAnotherUser_ReturnsNotFound()
    {
        await using var factory =
            new CustomWebApplicationFactory();

        var client = factory.CreateClient();

        var userAToken =
            await TestAuthHelper.RegisterAndLoginAsync(client);

        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", userAToken);

        var createRequest = new
        {
            categoryId = 1,
            amount = 500,
            plannedDate = DateOnly.FromDateTime(DateTime.Today.AddDays(5)),
            importanceLevel = "medium",
            paymentMethodId = 1
        };

        var createResponse = await client.PostAsJsonAsync(
            "/api/future-payments",
            createRequest
        );

        var createJson =
            await createResponse.Content.ReadFromJsonAsync<JsonElement>();

        var futurePaymentId =
            createJson.GetProperty("id").GetInt32();

        var userBToken =
            await TestAuthHelper.RegisterAndLoginAsync(client);

        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", userBToken);

        var response = await client.DeleteAsync(
            $"/api/future-payments/{futurePaymentId}"
        );

        Assert.Equal(
            HttpStatusCode.NotFound,
            response.StatusCode
        );
    }

    [Fact]
    public async Task UpdateFuturePayment_BelongingToAnotherUser_ReturnsNotFound()
    {
        await using var factory =
            new CustomWebApplicationFactory();

        var client = factory.CreateClient();

        var userAToken =
            await TestAuthHelper.RegisterAndLoginAsync(client);

        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", userAToken);

        var createRequest = new
        {
            categoryId = 1,
            amount = 500,
            plannedDate = DateOnly.FromDateTime(DateTime.Today.AddDays(5)),
            importanceLevel = "medium",
            paymentMethodId = 1
        };

        var createResponse = await client.PostAsJsonAsync(
            "/api/future-payments",
            createRequest
        );

        var createJson =
            await createResponse.Content.ReadFromJsonAsync<JsonElement>();

        var futurePaymentId =
            createJson.GetProperty("id").GetInt32();

        var userBToken =
            await TestAuthHelper.RegisterAndLoginAsync(client);

        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", userBToken);

        var updateRequest = new
        {
            categoryId = 1,
            amount = 750,
            importanceLevel = "high",
            paymentMethodId = 1
        };

        var response = await client.PutAsJsonAsync(
            $"/api/future-payments/{futurePaymentId}",
            updateRequest
        );

        Assert.Equal(
            HttpStatusCode.NotFound,
            response.StatusCode
        );
    }

}
