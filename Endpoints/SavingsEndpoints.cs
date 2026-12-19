using FinBudget.Api.Helpers;
using Npgsql;
using System.Security.Claims;

namespace FinBudget.Api.Endpoints;

public static class SavingsEndpoints
{
    public record Target(decimal Amount);
    public static void MapSavingsEndpoints(this WebApplication app)
    {
        var goals=app.MapGroup("/api/savings-goals").RequireAuthorization();
        goals.MapPut("/{period}", (DateOnly period,Target target,ClaimsPrincipal user,IConfiguration config,CancellationToken ct) =>
            Save(period,target.Amount,user,config,ct));
        goals.MapDelete("/{period}", (DateOnly period,ClaimsPrincipal user,IConfiguration config,CancellationToken ct) =>
            Save(period,null,user,config,ct));
    }

    private static async Task<IResult> Save(DateOnly period,decimal? amount,ClaimsPrincipal user,IConfiguration config,CancellationToken ct)
    {
        if (!UserIdHelper.TryGetUserId(user,out var uid)) return Results.Unauthorized();
        if (period.Day!=1 || period.Year is <2 or >9998 || amount.HasValue && !Money.IsValid(amount.Value))
            return Results.BadRequest(new { message="Ayın ilk gününü ve en fazla iki ondalık basamaklı pozitif bir tutar gir." });
        await using var db=new NpgsqlConnection(config.GetConnectionString("DefaultConnection"));
        await db.OpenAsync(ct);
        await using var cmd=new NpgsqlCommand(amount.HasValue ? """
            INSERT INTO savings_goals(user_id,period,amount) VALUES(@uid,@period,@amount)
            ON CONFLICT(user_id,period) DO UPDATE SET amount=EXCLUDED.amount
            """ : "DELETE FROM savings_goals WHERE user_id=@uid AND period=@period",db);
        cmd.Parameters.AddWithValue("uid",uid);
        cmd.Parameters.AddWithValue("period",period);
        if (amount.HasValue) cmd.Parameters.AddWithValue("amount",amount.Value);
        await cmd.ExecuteNonQueryAsync(ct);
        return Results.NoContent();
    }
}
