using System.Diagnostics;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace FinBudget.Api.Tests;

// The failure injection takes a short-lived table lock. Run it without other
// test collections so that unrelated writes do not queue behind the lock.
[CollectionDefinition("Future payment rollback", DisableParallelization = true)]
public sealed class FuturePaymentRollbackCollection { }

[Collection("Future payment rollback")]
public class FuturePaymentRollbackIntegrationTests
{
    [Theory]
    [InlineData("pay")]
    [InlineData("postpone")]
    public async Task PaymentUpdate_WhenCancelledAfterHistoryInsert_RollsBackBoth(string action)
    {
        var applicationName = $"finbudget-rollback-{Guid.NewGuid():N}";
        await using var factory = new CustomWebApplicationFactory();
        await using var testFactory = factory.WithWebHostBuilder(builder =>
            builder.ConfigureAppConfiguration((_, configuration) =>
            {
                var connection = PaymentTestDatabase.GetValidatedConnection(configuration.Build());
                // Identify only this test's HTTP backend; use the same guarded database.
                connection.ApplicationName = applicationName;
                connection.CommandTimeout = 15;
                configuration.AddInMemoryCollection(new Dictionary<string, string?>
                {
                    ["ConnectionStrings:DefaultConnection"] = connection.ConnectionString
                });
            }));

        using var client = testFactory.CreateClient();
        var token = await TestAuthHelper.RegisterAndLoginAsync(client);
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        var plannedDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(30));
        var newPlannedDate = plannedDate.AddDays(7);
        var createResponse = await client.PostAsJsonAsync("/api/future-payments", new
        {
            categoryId = 1,
            amount = 500,
            plannedDate,
            importanceLevel = "medium",
            paymentMethodId = 1
        });
        Assert.Equal(HttpStatusCode.Created, createResponse.StatusCode);
        var created = await createResponse.Content.ReadFromJsonAsync<JsonElement>();
        var id = created.GetProperty("id").GetInt32();
        var url = $"/api/future-payments/{id}/{action}";

        Task<HttpResponseMessage> SendActionAsync() => action == "pay"
            ? client.PatchAsync(url, null)
            : client.PatchAsJsonAsync(url, new { newPlannedDate });

        Assert.Empty(await PaymentTestDatabase.ReadHistoryAsync(testFactory, id));

        HttpResponseMessage? failedResponse = null;
        bool cancelled;
        await using (var blocker = await PaymentTestDatabase.OpenAsync(testFactory))
        await using (var observer = await PaymentTestDatabase.OpenAsync(testFactory))
        await using (var transaction = await blocker.BeginTransactionAsync())
        {
            // SHARE is compatible with the initial SELECT FOR UPDATE and the
            // history insert's FK check, but not with UPDATE's RowExclusiveLock.
            // No schema modification, trigger or data removal is necessary.
            await using var lockCommand = new NpgsqlCommand("""
                SET LOCAL lock_timeout = '5s';
                LOCK TABLE public.future_payments IN SHARE MODE;
                """, blocker, transaction);
            await lockCommand.ExecuteNonQueryAsync();

            var request = SendActionAsync();
            cancelled = await CancelBlockedUpdateAsync(observer, applicationName, blocker.ProcessID);
            if (cancelled)
            {
                // Keep the lock until the endpoint has responded to the error.
                failedResponse = await request.WaitAsync(TimeSpan.FromSeconds(20));
            }

            await transaction.RollbackAsync();
            failedResponse ??= await request.WaitAsync(TimeSpan.FromSeconds(20));
        }

        Assert.True(cancelled, "The test must observe UPDATE blocked after the history write, not an earlier failure.");
        Assert.Equal(HttpStatusCode.InternalServerError, failedResponse.StatusCode);

        var getResponse = await client.GetAsync($"/api/future-payments/{id}");
        Assert.Equal(HttpStatusCode.OK, getResponse.StatusCode);
        var payment = await getResponse.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("pending", payment.GetProperty("status").GetString());
        Assert.Equal(plannedDate.ToString("yyyy-MM-dd"), payment.GetProperty("plannedDate").GetString());
        Assert.Empty(await PaymentTestDatabase.ReadHistoryAsync(testFactory, id));

        // The exact same action succeeds after the temporary blocker is gone.
        var retry = await SendActionAsync();
        Assert.Equal(HttpStatusCode.OK, retry.StatusCode);
        var retriedResponse = await client.GetAsync($"/api/future-payments/{id}");
        Assert.Equal(HttpStatusCode.OK, retriedResponse.StatusCode);
        var retried = await retriedResponse.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(action == "pay" ? "paid" : "pending", retried.GetProperty("status").GetString());
        Assert.Equal((action == "pay" ? plannedDate : newPlannedDate).ToString("yyyy-MM-dd"),
            retried.GetProperty("plannedDate").GetString());
        Assert.Equal(new PaymentTestDatabase.HistoryRow(
            payment.GetProperty("userId").GetInt32(),
            action == "pay" ? "paid" : "postponed",
            plannedDate, action == "pay" ? null : newPlannedDate, "medium"),
            Assert.Single(await PaymentTestDatabase.ReadHistoryAsync(testFactory, id)));
    }

    private static async Task<bool> CancelBlockedUpdateAsync(
        NpgsqlConnection observer, string applicationName, int blockerPid)
    {
        // Only cancel a backend belonging to this test's unique application,
        // blocked by our own lock while executing UPDATE. Its granted history
        // RowExclusiveLock proves it has already attempted the history write.
        await using var command = new NpgsqlCommand("""
            SELECT pg_cancel_backend(activity.pid)
            FROM pg_stat_activity activity
            WHERE activity.application_name = @applicationName
              AND activity.datname = current_database()
              AND activity.usename = current_user
              AND activity.wait_event_type = 'Lock'
              AND ltrim(activity.query) LIKE 'UPDATE future_payments%'
              AND @blockerPid = ANY(pg_blocking_pids(activity.pid))
              AND EXISTS (
                  SELECT 1 FROM pg_locks history_lock
                  WHERE history_lock.pid = activity.pid
                    AND history_lock.relation = 'public.future_payment_history'::regclass
                    AND history_lock.mode = 'RowExclusiveLock'
                    AND history_lock.granted
              );
            """, observer);
        command.Parameters.AddWithValue("applicationName", applicationName);
        command.Parameters.AddWithValue("blockerPid", blockerPid);

        var deadline = Stopwatch.StartNew();
        while (deadline.Elapsed < TimeSpan.FromSeconds(5))
        {
            if (await command.ExecuteScalarAsync() is true)
                return true;
            await Task.Delay(50);
        }
        return false;
    }
}
