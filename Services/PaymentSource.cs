using Npgsql;
using NpgsqlTypes;

namespace FinBudget.Api.Services;

internal readonly record struct PaymentSource(int? AccountId, int? CardId, int? InstallmentCount)
{
    public int ResolveMethod(int method) =>
        method != 0 ? method : CardId.HasValue || InstallmentCount > 1 ? 3 : AccountId.HasValue ? 2 : 0;

    public bool IsValid(int method, decimal amount, DateOnly date) =>
        AccountId is not <= 0 && CardId is not <= 0 &&
        !(AccountId.HasValue && CardId.HasValue) &&
        (!AccountId.HasValue || method is 1 or 2) &&
        (!CardId.HasValue || method == 3) &&
        (InstallmentCount is null or 1 || method == 3) &&
        ValidCount(InstallmentCount ?? 1, amount, date);

    public static bool ValidCount(int count, decimal amount, DateOnly date) =>
        count is >= 1 and <= 120 && amount * 100 >= count &&
        (count == 1 || (date != default && date <= DateOnly.MaxValue.AddMonths(1 - count)));

    public void Bind(NpgsqlCommand cmd)
    {
        cmd.Parameters.AddWithValue("account", NpgsqlDbType.Integer, (object?)AccountId ?? DBNull.Value);
        cmd.Parameters.AddWithValue("card", NpgsqlDbType.Integer, (object?)CardId ?? DBNull.Value);
        cmd.Parameters.AddWithValue("parts", NpgsqlDbType.Smallint,
            InstallmentCount is int count ? (short)count : DBNull.Value);
    }

    public async Task<bool> IsActiveAsync(NpgsqlConnection db, NpgsqlTransaction? tx, int uid, CancellationToken ct)
    {
        if (AccountId == null && CardId == null) return true;
        var sql = AccountId != null
            ? "SELECT 1 FROM accounts WHERE user_id=@uid AND id=@source AND NOT archived"
            : "SELECT 1 FROM cards WHERE user_id=@uid AND id=@source AND NOT archived";
        await using var query = new NpgsqlCommand(sql, db, tx);
        query.Parameters.AddWithValue("uid", uid);
        query.Parameters.AddWithValue("source", (AccountId ?? CardId)!.Value);
        return await query.ExecuteScalarAsync(ct) != null;
    }
}

internal static class Installments
{
    // Her tarihi alışveriş gününden hesapla. Bölünmeyen kuruşları ilk taksitlere dağıt.
    public const string Schedule = """
        WITH spending AS (
            SELECT e.id, e.user_id, e.category_id, e.account_id, e.card_id, e.place,
                   e.installment_count, n + 1 AS installment_number,
                   (e.date + make_interval(months => n))::date AS date,
                   trunc(e.amount / e.installment_count, 2)
                       + CASE WHEN n < mod(e.amount * 100, e.installment_count) THEN 0.01 ELSE 0 END AS amount
            FROM expenses e
            CROSS JOIN LATERAL generate_series(0, e.installment_count - 1) AS parts(n)
            WHERE e.user_id=@userId
        )

        """;
}
