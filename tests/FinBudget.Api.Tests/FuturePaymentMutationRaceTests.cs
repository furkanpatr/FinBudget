using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using FinBudget.Api.Models;
using Npgsql;

namespace FinBudget.Api.Tests;

public class FuturePaymentMutationRaceTests
{
    [Theory]
    [InlineData("pay", "update", HttpStatusCode.Conflict)]
    [InlineData("update", "pay", HttpStatusCode.OK)]
    [InlineData("pay", "delete", HttpStatusCode.Conflict)]
    [InlineData("delete", "pay", HttpStatusCode.NotFound)]
    [InlineData("postpone", "delete", HttpStatusCode.Conflict)]
    [InlineData("delete", "postpone", HttpStatusCode.NotFound)]
    [InlineData("postpone", "update", HttpStatusCode.Conflict)]
    [InlineData("update", "postpone", HttpStatusCode.OK)]
    public async Task CompetingMutations_RespectRowLockOrder(
        string first, string second, HttpStatusCode expectedSecondStatus)
    {
        await using var factory = new CustomWebApplicationFactory();
        using var client = factory.CreateClient();
        var token = await TestAuthHelper.RegisterAndLoginAsync(client);
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);

        var plannedDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(2));
        var postponedDate = plannedDate.AddDays(3);
        const decimal originalAmount = 100.25m;
        const decimal updatedAmount = 200.50m;
        using var create = await client.PostAsJsonAsync("/api/future-payments",
            new FuturePaymentRequest(1, originalAmount, plannedDate, "medium", 1));
        Assert.Equal(HttpStatusCode.Created, create.StatusCode);
        var created = await create.Content.ReadFromJsonAsync<JsonElement>();
        var paymentId = created.GetProperty("id").GetInt32();
        var url = $"/api/future-payments/{paymentId}";

        Task<HttpResponseMessage> StartRequest(string action) => action switch
        {
            "pay" => client.PatchAsync($"{url}/pay", null),
            "postpone" => client.PatchAsJsonAsync($"{url}/postpone",
                new FuturePaymentPostponeRequest(postponedDate)),
            "update" => client.PutAsJsonAsync(url,
                new FuturePaymentUpdateRequest(1, updatedAmount, "high", 1)),
            "delete" => client.DeleteAsync(url),
            _ => throw new ArgumentOutOfRangeException(nameof(action))
        };

        await using var blocker = await PaymentTestDatabase.OpenAsync(factory);
        await using var observer = await PaymentTestDatabase.OpenAsync(factory);
        Task<HttpResponseMessage> firstTask;
        Task<HttpResponseMessage>? secondTask = null;
        var bothWaiting = false;
        int userId;
        await using (var transaction = await blocker.BeginTransactionAsync())
        {
            await using var lockPayment = new NpgsqlCommand("""
                SELECT user_id FROM public.future_payments WHERE id = @id FOR UPDATE;
                """, blocker, transaction);
            lockPayment.Parameters.AddWithValue("id", paymentId);
            userId = Assert.IsType<int>(await lockPayment.ExecuteScalarAsync());

            firstTask = StartRequest(first);
            if (await PaymentTestDatabase.WaitForPaymentLockWaitersAsync(
                observer, blocker.ProcessID, expectedCount: 1))
            {
                secondTask = StartRequest(second);
                bothWaiting = await PaymentTestDatabase.WaitForPaymentLockWaitersAsync(
                    observer, blocker.ProcessID, expectedCount: 2);
            }
        }

        using var firstResponse = await firstTask;
        Assert.NotNull(secondTask);
        using var secondResponse = await secondTask;
        Assert.True(bothWaiting, $"Both requests ({first}, {second}) must queue behind the row lock.");
        Assert.Equal(HttpStatusCode.OK, firstResponse.StatusCode);
        Assert.Equal(expectedSecondStatus, secondResponse.StatusCode);

        var deleted = first == "delete";
        var updated = first == "update";
        var paid = first == "pay" || (updated && second == "pay");
        var postponed = first == "postpone" || (updated && second == "postpone");
        var expectedImportance = updated ? "high" : "medium";

        var payment = await ReadPaymentAsync(observer, userId, paymentId);
        if (deleted)
        {
            Assert.Null(payment);
        }
        else
        {
            Assert.Equal(new PaymentRow(
                paid ? "paid" : "pending",
                postponed ? postponedDate : plannedDate,
                updated ? updatedAmount : originalAmount,
                expectedImportance), payment);
        }

        // The user filter also finds history whose payment foreign key was cleared by DELETE.
        var history = await ReadUserHistoryAsync(observer, userId);
        if (deleted)
        {
            Assert.Empty(history);
        }
        else
        {
            Assert.Equal(new LinkedHistoryRow(paymentId, new PaymentTestDatabase.HistoryRow(
                userId, paid ? "paid" : "postponed", plannedDate, postponed ? postponedDate : null,
                expectedImportance)), Assert.Single(history));
        }
    }

    private sealed record PaymentRow(string Status, DateOnly Date, decimal Amount, string ImportanceLevel);

    private static async Task<PaymentRow?> ReadPaymentAsync(NpgsqlConnection connection, int userId, int paymentId)
    {
        await using var command = new NpgsqlCommand("""
            SELECT status, planned_date, amount, importance_level
            FROM public.future_payments
            WHERE user_id = @userId AND id = @paymentId;
            """, connection);
        command.Parameters.AddWithValue("userId", userId);
        command.Parameters.AddWithValue("paymentId", paymentId);

        await using var reader = await command.ExecuteReaderAsync();
        return await reader.ReadAsync()
            ? new PaymentRow(reader.GetString(0), reader.GetFieldValue<DateOnly>(1),
                reader.GetDecimal(2), reader.GetString(3))
            : null;
    }

    private sealed record LinkedHistoryRow(int? PaymentId, PaymentTestDatabase.HistoryRow Event);

    private static async Task<List<LinkedHistoryRow>> ReadUserHistoryAsync(NpgsqlConnection connection, int userId)
    {
        await using var command = new NpgsqlCommand("""
            SELECT future_payment_id, action, old_planned_date, new_planned_date, importance_level
            FROM public.future_payment_history
            WHERE user_id = @userId
            ORDER BY id;
            """, connection);
        command.Parameters.AddWithValue("userId", userId);

        var history = new List<LinkedHistoryRow>();
        await using var reader = await command.ExecuteReaderAsync();
        while (await reader.ReadAsync())
        {
            history.Add(new LinkedHistoryRow(reader.IsDBNull(0) ? null : reader.GetInt32(0),
                new PaymentTestDatabase.HistoryRow(userId, reader.GetString(1),
                    reader.GetFieldValue<DateOnly>(2), reader.IsDBNull(3) ? null : reader.GetFieldValue<DateOnly>(3),
                    reader.GetString(4))));
        }

        return history;
    }
}
