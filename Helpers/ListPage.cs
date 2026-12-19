using Npgsql;
using NpgsqlTypes;

namespace FinBudget.Api.Helpers;

internal static class ListPage
{
    public static bool Valid(int? limit, int? offset) =>
        limit is null ? offset is null : limit is >= 1 and <= 200 && offset is not < 0;

    public static IResult Invalid() =>
        Results.BadRequest(new { message = "Sayfa boyutu (limit) 1–200 arasında, başlangıç (offset) en az 0 olmalıdır." });

    public static void Bind(NpgsqlCommand command, int? limit, int? offset)
    {
        // PostgreSQL LIMIT NULL preserves the original unpaged API.
        command.Parameters.Add("limit", NpgsqlDbType.Integer).Value = (object?)limit ?? DBNull.Value;
        command.Parameters.AddWithValue("offset", offset ?? 0);
    }
}
