using System.Net;
using Npgsql;

namespace FinBudget.Api.Services;

public sealed class PushScheduler(PushDevices devices, IPushDelivery delivery, IConfiguration config,
    ILogger<PushScheduler> logger) : BackgroundService
{
    private readonly Dictionary<string,DateTimeOffset> tests = new();
    private DateTimeOffset nextCheck;
    private static readonly TimeZoneInfo Istanbul=TimeZoneInfo.FindSystemTimeZoneById("Europe/Istanbul");

    public bool ScheduleTest(string endpoint, DateTimeOffset now)
    {
        lock (tests)
        {
            if (tests.Count>=30 || tests.ContainsKey(endpoint)) return false;
            tests.Add(endpoint,now.AddSeconds(30));
            return true;
        }
    }

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(2));
        while (await timer.WaitForNextTickAsync(ct))
        {
            try { await TickAsync(DateTimeOffset.UtcNow,ct); }
            catch (Exception ex) when (!ct.IsCancellationRequested)
            {
                logger.LogWarning("Reminder check failed: {Type}",ex.GetType().Name);
            }
        }
    }

    public async Task TickAsync(DateTimeOffset now,CancellationToken ct)
    {
        string[] ready;
        lock (tests)
        {
            ready = tests.Where(t=>t.Value<=now).Select(t=>t.Key).ToArray();
            foreach (var url in ready) tests.Remove(url);
        }
        foreach (var url in ready) await Deliver(url,null,default,ct);

        var local=TimeZoneInfo.ConvertTime(now,Istanbul);
        if (now<nextCheck || local.Hour is <9 or >=22) return;
        nextCheck=config["FINBUDGET_MANAGED_HOST"] is null
            ? now.AddMinutes(5) : now.AddHours(1).AddMinutes(-local.Minute);
        var today=DateOnly.FromDateTime(local.DateTime);
        var pending=devices.Snapshot().Where(kv=>kv.Value.Sent!=today && local.Hour>=kv.Value.Hour).ToArray();
        if (pending.Length==0) return;
        var recipients=new HashSet<int>();
        var due=new HashSet<int>();
        await using (var db=new NpgsqlConnection(config.GetConnectionString("DefaultConnection")))
        {
            await db.OpenAsync(ct);
            await using var query=new NpgsqlCommand("""
                SELECT user_id,planned_date<=@today FROM future_payments
                WHERE user_id=ANY(@ids) AND status='pending'
                  AND (planned_date <= @today OR planned_date - @today IN (1,3,7))
                UNION
                SELECT user_id,next_due_date<=@today FROM recurring_payments
                WHERE user_id=ANY(@ids) AND is_active AND
                    (next_due_date <= @today OR (automatic AND next_due_date - @today IN (1,3,7)))
                """,db);
            query.Parameters.AddWithValue("ids",pending.Select(d=>d.Value.UserId).Distinct().ToArray());
            query.Parameters.AddWithValue("today",today);
            await using var reader=await query.ExecuteReaderAsync(ct);
            while(await reader.ReadAsync(ct))
            {
                recipients.Add(reader.GetInt32(0));
                if (reader.GetBoolean(1)) due.Add(reader.GetInt32(0));
            }
        }
        foreach (var (url,device) in pending)
            if ((device.Upcoming ? recipients : due).Contains(device.UserId)) await Deliver(url,device,today,ct);
    }

    private async Task Deliver(string url,PushDevices.Device? device,DateOnly day,CancellationToken ct)
    {
        try
        {
            // A user may have opted out while we were checking the other recipients.
            if (device != null && !devices.IsCurrent(url,device)) return;
            var status=await delivery.SendAsync(url,ct);
            if (status is HttpStatusCode.NotFound or HttpStatusCode.Gone)
            {
                if (device!=null) devices.Change(url,device.UserId,remove:true,expected:device);
            }
            else if ((int)status is >=200 and <300)
            {
                if (device!=null) devices.Change(url,device.UserId,sent:day,expected:device);
            }
            else logger.LogWarning("Push provider returned {Status}",(int)status);
        }
        catch (Exception ex) when (!ct.IsCancellationRequested)
        {
            logger.LogWarning("Push delivery failed: {Type}",ex.GetType().Name);
        }
    }
}
