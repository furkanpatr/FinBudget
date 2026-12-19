using Npgsql;

namespace FinBudget.Api.Services;

// No request, identity, URL or event timeline is stored in this accumulator.
internal sealed class FeatureUsage(IConfiguration config, ILogger<FeatureUsage> logger) : BackgroundService
{
    private static readonly TimeZoneInfo Istanbul = TimeZoneInfo.FindSystemTimeZoneById("Europe/Istanbul");
    private readonly object gate = new();
    private Dictionary<(DateOnly Day, string Feature), long> counts = new();
    internal bool Enabled { get; } = config.GetValue("Analytics:Enabled", true);
    private static DateOnly Today => DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, Istanbul));

    internal void Count(string feature)
    {
        if (!Enabled) return;
        var key = (Today, feature);
        lock (gate) counts[key] = counts.GetValueOrDefault(key) + 1;
    }

    internal IReadOnlyDictionary<(DateOnly Day, string Feature), long> Snapshot()
    {
        lock (gate) return new Dictionary<(DateOnly, string), long>(counts);
    }

    internal async Task FlushAsync(CancellationToken ct)
    {
        Dictionary<(DateOnly Day, string Feature), long> batch;
        lock (gate)
        {
            if (counts.Count == 0) return;
            batch = counts;
            counts = new();
        }

        try
        {
            var today = Today;
            var rows = batch.Where(x => x.Key.Day <= today && x.Key.Day > today.AddDays(-7))
                .OrderBy(x => x.Key.Day).ThenBy(x => x.Key.Feature, StringComparer.Ordinal).ToArray();
            if (rows.Length == 0) return;
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(TimeSpan.FromSeconds(8));
            await using var db = new NpgsqlConnection(config.GetConnectionString("DefaultConnection"));
            await db.OpenAsync(timeout.Token);
            await using var cmd = new NpgsqlCommand("""
                SELECT public.add_feature_usage(day, feature, uses)
                FROM unnest(@days, @features, @counts) AS data(day, feature, uses)
                """, db);
            cmd.Parameters.AddWithValue("days", rows.Select(r => r.Key.Day).ToArray());
            cmd.Parameters.AddWithValue("features", rows.Select(r => r.Key.Feature).ToArray());
            cmd.Parameters.AddWithValue("counts", rows.Select(r => r.Value).ToArray());
            await cmd.ExecuteNonQueryAsync(timeout.Token);
        }
        catch (Exception ex)
        {
            // Do not replay a batch with an uncertain commit or log database details.
            logger.LogWarning("Usage counters could not be saved ({FailureType}).", ex.GetType().Name);
        }
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!Enabled) return;
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(1));
        try
        {
            while (await timer.WaitForNextTickAsync(stoppingToken))
                await FlushAsync(CancellationToken.None);
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { }
        finally { await FlushAsync(CancellationToken.None); }
    }
}
