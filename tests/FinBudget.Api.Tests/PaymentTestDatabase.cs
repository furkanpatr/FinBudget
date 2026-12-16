using System.Diagnostics;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

namespace FinBudget.Api.Tests;

internal static class PaymentTestDatabase
{
    internal static NpgsqlConnectionStringBuilder GetValidatedConnection(
        IConfiguration configuration)
    {
        var connectionString = configuration.GetConnectionString("DefaultConnection");
        if (string.IsNullOrWhiteSpace(connectionString))
            throw new InvalidOperationException("The test factory has no database connection.");

        // This is an already-resolved factory connection, so validate it as an
        // explicit target. Never fall back to User Secrets for direct test SQL.
        return new NpgsqlConnectionStringBuilder(
            TestDatabaseConnection.Resolve(connectionString, () => null));
    }

    internal static async Task<NpgsqlConnection> OpenAsync(
        WebApplicationFactory<Program> factory)
    {
        var configuration = factory.Services.GetRequiredService<IConfiguration>();
        var builder = GetValidatedConnection(configuration);
        var connection = new NpgsqlConnection(builder.ConnectionString);
        try
        {
            await connection.OpenAsync();
            return connection;
        }
        catch
        {
            await connection.DisposeAsync();
            throw;
        }
    }

    internal static async Task<bool> WaitForPaymentLockWaitersAsync(
        NpgsqlConnection observer, int blockerPid, int expectedCount)
    {
        // PostgreSQL can queue the second row waiter behind the first, so follow
        // each waiter's blocking chain back to the transaction holding the row.
        await using var command = new NpgsqlCommand("""
            WITH RECURSIVE blocking_chain(waiter_pid, blocker_pid) AS (
                SELECT activity.pid, blocker.pid
                FROM pg_stat_activity activity
                CROSS JOIN LATERAL unnest(pg_blocking_pids(activity.pid)) AS blocker(pid)
                WHERE activity.datname = current_database()
                  AND activity.usename = current_user
                  AND activity.wait_event_type = 'Lock'
                  AND activity.query LIKE '%FROM future_payments%FOR UPDATE%'
                UNION
                SELECT chain.waiter_pid, blocker.pid
                FROM blocking_chain chain
                CROSS JOIN LATERAL unnest(pg_blocking_pids(chain.blocker_pid)) AS blocker(pid)
                WHERE chain.blocker_pid <> @blockerPid
            )
            SELECT count(*) FROM blocking_chain WHERE blocker_pid = @blockerPid;
            """, observer) { CommandTimeout = 2 };
        command.Parameters.AddWithValue("blockerPid", blockerPid);

        var deadline = Stopwatch.StartNew();
        while (deadline.Elapsed < TimeSpan.FromSeconds(10))
        {
            if (await command.ExecuteScalarAsync() is long count && count == expectedCount)
                return true;

            await Task.Delay(50);
        }

        return false;
    }

    internal sealed record HistoryRow(
        int UserId,
        string Action,
        DateOnly OldPlannedDate,
        DateOnly? NewPlannedDate,
        string ImportanceLevel);

    internal static async Task<List<HistoryRow>> ReadHistoryAsync(
        WebApplicationFactory<Program> factory, int paymentId)
    {
        await using var connection = await OpenAsync(factory);
        await using var command = new NpgsqlCommand("""
            SELECT user_id, action, old_planned_date, new_planned_date, importance_level
            FROM public.future_payment_history
            WHERE future_payment_id = @paymentId
            ORDER BY id;
            """, connection);
        command.Parameters.AddWithValue("paymentId", paymentId);

        var history = new List<HistoryRow>();
        await using var reader = await command.ExecuteReaderAsync();
        while (await reader.ReadAsync())
        {
            history.Add(new HistoryRow(
                reader.GetInt32(0),
                reader.GetString(1),
                reader.GetFieldValue<DateOnly>(2),
                reader.IsDBNull(3) ? null : reader.GetFieldValue<DateOnly>(3),
                reader.GetString(4)));
        }

        return history;
    }
}
