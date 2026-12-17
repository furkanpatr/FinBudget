using System.Security.Claims;
using System.Text.Json.Serialization;
using FinBudget.Api.Helpers;
using FinBudget.Api.Services;
using Npgsql;

namespace FinBudget.Api.Endpoints;

public static class PaymentSourceEndpoints
{
    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    public record NameRequest(string Name);
    public record ArchiveRequest(bool Archived);
    public record NamedSource(int Id, string Name, bool Archived);

    public static void MapPaymentSourceEndpoints(this WebApplication app)
    {
        MapNames(app, "accounts");
        MapNames(app, "cards");
        app.MapGet("/api/installments", async (ClaimsPrincipal user, IConfiguration config,
            int? expenseId, int? cardId, CancellationToken ct) =>
        {
            if (!UserIdHelper.TryGetUserId(user, out var uid)) return Results.Unauthorized();
            if (expenseId is <= 0 || cardId is <= 0) return Results.BadRequest();
            await using var db = new NpgsqlConnection(config.GetConnectionString("DefaultConnection"));
            await db.OpenAsync(ct);
            await using var cmd = new NpgsqlCommand(Installments.Schedule + """
                SELECT s.id, s.place, s.date, s.amount, s.installment_number, s.installment_count,
                       s.card_id, c.name, e.amount
                FROM spending s JOIN expenses e ON e.id=s.id
                LEFT JOIN cards c ON c.id=s.card_id AND c.user_id=s.user_id
                WHERE s.installment_count>1 AND (@expense=0 OR s.id=@expense)
                  AND (@card=0 OR s.card_id=@card)
                ORDER BY s.date, s.id
                """, db);
            cmd.Parameters.AddWithValue("userId", uid);
            cmd.Parameters.AddWithValue("expense", expenseId ?? 0);
            cmd.Parameters.AddWithValue("card", cardId ?? 0);
            var rows = new List<object>();
            await using var r = await cmd.ExecuteReaderAsync(ct);
            while (await r.ReadAsync(ct))
                rows.Add(new
                {
                    expenseId = r.GetInt32(0), place = r.IsDBNull(1) ? null : r.GetString(1),
                    date = r.GetFieldValue<DateOnly>(2), amount = r.GetDecimal(3),
                    installmentNumber = r.GetInt32(4), installmentCount = r.GetInt16(5),
                    cardId = r.IsDBNull(6) ? (int?)null : r.GetInt32(6),
                    cardName = r.IsDBNull(7) ? null : r.GetString(7), totalAmount = r.GetDecimal(8)
                });
            return Results.Ok(rows);
        }).RequireAuthorization();
    }

    private static void MapNames(WebApplication app, string table)
    {
        var group = app.MapGroup("/api/" + table).RequireAuthorization();
        group.MapGet("", async (ClaimsPrincipal user, IConfiguration config, bool? includeArchived, CancellationToken ct) =>
        {
            if (!UserIdHelper.TryGetUserId(user, out var uid)) return Results.Unauthorized();
            await using var db = new NpgsqlConnection(config.GetConnectionString("DefaultConnection"));
            await db.OpenAsync(ct);
            await using var query = new NpgsqlCommand(
                $"SELECT id,name,archived FROM {table} WHERE user_id=@uid AND (@all OR NOT archived) ORDER BY name,id", db);
            query.Parameters.AddWithValue("uid", uid);
            query.Parameters.AddWithValue("all", includeArchived == true);
            await using var reader = await query.ExecuteReaderAsync(ct);
            var rows = new List<NamedSource>();
            while (await reader.ReadAsync(ct))
                rows.Add(new(reader.GetInt32(0), reader.GetString(1), reader.GetBoolean(2)));
            return Results.Ok(rows);
        });
        group.MapPost("", (NameRequest body, ClaimsPrincipal user, IConfiguration config, CancellationToken ct) =>
            Save(null, body.Name, null, user, config, ct));
        group.MapPut("/{id:int}", (int id, NameRequest body, ClaimsPrincipal user, IConfiguration config, CancellationToken ct) =>
            Save(id, body.Name, null, user, config, ct));
        group.MapPatch("/{id:int}/archive", (int id, ArchiveRequest body, ClaimsPrincipal user, IConfiguration config, CancellationToken ct) =>
            Save(id, null, body.Archived, user, config, ct));

        async Task<IResult> Save(int? id, string? name, bool? archived, ClaimsPrincipal user,
            IConfiguration config, CancellationToken ct)
        {
            if (!UserIdHelper.TryGetUserId(user, out var uid)) return Results.Unauthorized();
            name = name?.Trim();
            if (id is <= 0 || (archived == null && (string.IsNullOrWhiteSpace(name) ||
                name.Length > 80 || name.Any(char.IsControl) || name.Count(char.IsDigit) >= 12)))
                return Results.BadRequest(new { message = "Sadece kısa bir ad girin. Kart veya hesap numarası yazmayın." });
            var sql = id == null
                ? $"INSERT INTO {table}(user_id,name) VALUES(@uid,@name)"
                : archived == null
                    ? $"UPDATE {table} SET name=@name WHERE user_id=@uid AND id=@id"
                    : $"UPDATE {table} SET archived=@archived WHERE user_id=@uid AND id=@id";
            await using var db = new NpgsqlConnection(config.GetConnectionString("DefaultConnection"));
            await db.OpenAsync(ct);
            await using var cmd = new NpgsqlCommand(sql + " RETURNING id,name,archived", db);
            cmd.Parameters.AddWithValue("uid", uid);
            if (id.HasValue) cmd.Parameters.AddWithValue("id", id.Value);
            if (archived.HasValue) cmd.Parameters.AddWithValue("archived", archived.Value);
            else cmd.Parameters.AddWithValue("name", name!);
            try
            {
                await using var reader = await cmd.ExecuteReaderAsync(ct);
                if (!await reader.ReadAsync(ct)) return Results.NotFound();
                var row = new NamedSource(reader.GetInt32(0), reader.GetString(1), reader.GetBoolean(2));
                return id == null ? Results.Created($"/api/{table}/{row.Id}", row) : Results.Ok(row);
            }
            catch (PostgresException e) when (e.SqlState == PostgresErrorCodes.UniqueViolation)
            {
                return Results.Conflict(new { message = "Bu ad zaten kayıtlı. Arşivi de kontrol edin." });
            }
        }
    }
}
