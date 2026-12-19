using Npgsql;
using FinBudget.Api.Helpers;
using FinBudget.Api.Services;

namespace FinBudget.Api.Endpoints;

public static class PushEndpoints
{
    public record Target(string Endpoint, int? Hour=null, bool Upcoming=true);

    public static void MapPushEndpoints(this WebApplication app)
    {
        app.MapGet("/api/push/key",(PushDevices devices)=>Results.Ok(new {devices.PublicKey}));
        app.MapPost("/api/push/test",(Target target,PushScheduler scheduler)=>
        {
            if (!BrowserPush.Allowed(target.Endpoint)) return Results.BadRequest();
            return scheduler.ScheduleTest(target.Endpoint,DateTimeOffset.UtcNow)
                ? Results.Accepted() : Results.StatusCode(429);
        }).RequireRateLimiting("push-test");

        app.MapPost("/api/push/{operation}",async (string operation,Target target,HttpContext context,PushDevices devices,IConfiguration config,CancellationToken ct)=>
        {
            if (!UserIdHelper.TryGetUserId(context.User,out var uid)) return Results.Unauthorized();
            if (!BrowserPush.Allowed(target.Endpoint)) return Results.BadRequest();
            // Serialize device registration with account deletion, even after token validation.
            await using var db = new NpgsqlConnection(config.GetConnectionString("DefaultConnection"));
            await db.OpenAsync(ct);
            await using var tx = await db.BeginTransactionAsync(ct);
            await using var owner = new NpgsqlCommand("SELECT id FROM users WHERE id=@uid FOR KEY SHARE",db,tx);
            owner.Parameters.AddWithValue("uid",uid);
            if (await owner.ExecuteScalarAsync(ct) is null) return Results.Unauthorized();
            var device=devices.Snapshot(db).GetValueOrDefault(target.Endpoint);
            if (device?.UserId!=uid) device=null;
            IResult result = operation switch
            {
                "enable" => devices.Change(target.Endpoint,uid,owner:db) ? Results.NoContent() : Results.StatusCode(429),
                "disable" => Results.Ok(new {removed=devices.Change(target.Endpoint,uid,remove:true,owner:db)}),
                "status" => Results.Ok(new {enabled=device!=null,hour=device?.Hour,upcoming=device?.Upcoming}),
                "preferences" when target.Hour is >=9 and <=21 =>
                    devices.Change(target.Endpoint,uid,hour:target.Hour,upcoming:target.Upcoming,owner:db)
                    ? Results.NoContent() : Results.NotFound(),
                "preferences" => Results.BadRequest(),
                _ => Results.NotFound()
            };
            await tx.CommitAsync(CancellationToken.None);
            return result;
        }).RequireAuthorization();
    }
}
