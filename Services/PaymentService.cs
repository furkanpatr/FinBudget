using FinBudget.Api.Helpers;
using Npgsql;

namespace FinBudget.Api.Services;

// Çağıran işlem, belge satırları dahil bütün değişiklikleri birlikte kaydeder.
internal sealed class PaymentService(NpgsqlConnection db, NpgsqlTransaction tx, int userId)
{
    internal record Plan(int Id, DateOnly Date, decimal Amount, int CategoryId, int MethodId,
        string Importance, bool Paid);

    internal record Purchase(DateOnly Date, decimal Amount, int CategoryId, int MethodId,
        string Place, int? ExistingExpenseId, bool SeparatePurchase, PaymentSource Source,
        DateOnly? StatementDate = null);

    private NpgsqlCommand Command(string sql)
    {
        var command = new NpgsqlCommand(sql, db, tx);
        command.Parameters.AddWithValue("uid", userId);
        return command;
    }

    public async Task<Dictionary<int, Plan>> LockAsync(int[] ids, CancellationToken ct)
    {
        var plans = new Dictionary<int, Plan>();
        // Çok satırlı onaylarda da önce planları aynı sırada, ardından kullanıcıyı kilitle.
        if (ids.Length > 0)
        {
            await using var query = Command("""
                SELECT id, planned_date, amount, category_id, payment_method_id, importance_level, status
                FROM future_payments WHERE user_id=@uid AND id=ANY(@ids)
                ORDER BY id FOR UPDATE
                """);
            query.Parameters.AddWithValue("ids", ids);
            await using var reader = await query.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
            {
                int id = reader.GetInt32(0);
                plans.Add(id, new(id, reader.IsDBNull(1) ? default : reader.GetFieldValue<DateOnly>(1),
                    reader.GetDecimal(2), reader.IsDBNull(3) ? 0 : reader.GetInt32(3),
                    reader.IsDBNull(4) ? 0 : reader.GetInt32(4), reader.GetString(5), reader.GetString(6) == "paid"));
            }
        }
        await using var gate = Command("SELECT pg_advisory_xact_lock(61006, @uid)");
        await gate.ExecuteNonQueryAsync(ct);
        return plans;
    }

    public async Task<int?> RecordAsync(Plan? plan, Purchase item, bool fromDocument, CancellationToken ct)
    {
        if (!Money.IsValid(item.Amount) || !FinancialDate.Valid(item.Date) || item.CategoryId <= 0 || item.MethodId <= 0 ||
            (plan != null && (plan.Paid || plan.Date == default || plan.CategoryId != item.CategoryId ||
                plan.MethodId != item.MethodId || plan.Amount != item.Amount)))
            return null;

        var source = item.Source;
        if (!source.IsValid(item.MethodId, item.Amount, item.Date)) return null;
        int expense;
        if (item.ExistingExpenseId is int existing)
        {
            await using var check = Command("""
                SELECT id FROM expenses WHERE user_id=@uid AND id=@id AND amount=@amount
                AND (date=@date OR (@scheduled AND (date=@printed OR date_trunc('month',date::timestamp)=date_trunc('month',@date::timestamp))))
                AND (@parts IS NULL OR installment_count=@parts)
                AND (@card IS NULL OR card_id=@card) AND (@account IS NULL OR account_id=@account)
                AND category_id=@category AND payment_method_id=@method FOR UPDATE
                """);
            check.Parameters.AddWithValue("id", existing);
            AddDetails(check);
            source.Bind(check);
            BindStatement(check);
            if (await check.ExecuteScalarAsync(ct) == null) return null;
            expense = existing;
        }
        else
        {
            if (!await source.IsActiveAsync(db, tx, userId, ct)) return null;
            if (!item.SeparatePurchase)
            {
                // İki ayrı planın tutarı aynı olabilir. Başka bir plana bağlı gideri elle ödemede tekrar önermiyoruz.
                await using var duplicate = Command("""
                    SELECT 1 FROM expenses e WHERE e.user_id=@uid AND e.amount=@amount
                    AND (e.date=@date OR (@scheduled AND e.installment_count=@parts
                        AND (e.date=@printed OR date_trunc('month',e.date::timestamp)=date_trunc('month',@date::timestamp))))
                    AND (@fromDocument OR NOT EXISTS (
                        SELECT 1 FROM payment_expenses WHERE expense_id=e.id
                    )) LIMIT 1
                    """);
                source.Bind(duplicate);
                BindStatement(duplicate);
                duplicate.Parameters.AddWithValue("fromDocument", fromDocument);
                duplicate.Parameters.AddWithValue("amount", item.Amount);
                duplicate.Parameters.AddWithValue("date", item.Date);
                if (await duplicate.ExecuteScalarAsync(ct) != null) return null;
            }
            await using var insert = Command("""
                INSERT INTO expenses(user_id, category_id, amount, date, place, description, payment_method_id, account_id, card_id, installment_count)
                VALUES(@uid,@category,@amount,@date,@place,@description,@method,@account,@card,COALESCE(@parts,1)) RETURNING id
                """);
            AddDetails(insert);
            source.Bind(insert);
            insert.Parameters.AddWithValue("place", item.Place);
            insert.Parameters.AddWithValue("description", fromDocument ? "Belgeden aktarıldı" : "Planlı ödeme");
            expense = (int)(await insert.ExecuteScalarAsync(ct))!;
        }
        if (plan == null) return expense;

        await AddHistoryAsync(plan, null, ct);
        await using var update = Command("""
            UPDATE future_payments SET status='paid'
            WHERE id=@plan AND user_id=@uid AND status='pending'
            """);
        update.Parameters.AddWithValue("plan", plan.Id);
        if (await update.ExecuteNonQueryAsync(ct) != 1) return null;

        await using var link = Command("""
            INSERT INTO payment_expenses(future_payment_id, expense_id)
            VALUES(@plan, @expense) ON CONFLICT DO NOTHING
            """);
        link.Parameters.AddWithValue("plan", plan.Id);
        link.Parameters.AddWithValue("expense", expense);
        return await link.ExecuteNonQueryAsync(ct) == 1 ? expense : null;

        void BindStatement(NpgsqlCommand cmd)
        {
            // Bazı ekstrelerde her taksitte ilk alışveriş tarihi tekrar yazılır.
            cmd.Parameters.AddWithValue("scheduled", item.StatementDate.HasValue);
            cmd.Parameters.AddWithValue("printed", item.StatementDate ?? item.Date);
        }

        void AddDetails(NpgsqlCommand cmd)
        {
            cmd.Parameters.AddWithValue("amount", item.Amount);
            cmd.Parameters.AddWithValue("date", item.Date);
            cmd.Parameters.AddWithValue("category", item.CategoryId);
            cmd.Parameters.AddWithValue("method", item.MethodId);
        }
    }

    public async Task<bool> PostponeAsync(Plan plan, DateOnly newDate, CancellationToken ct)
    {
        if (plan.Paid || plan.Date == default || !FinancialDate.Valid(newDate) || newDate <= plan.Date) return false;
        await AddHistoryAsync(plan, newDate, ct);
        await using var update = Command("""
            UPDATE future_payments SET planned_date=@date
            WHERE id=@plan AND user_id=@uid AND status='pending'
            """);
        update.Parameters.AddWithValue("date", newDate);
        update.Parameters.AddWithValue("plan", plan.Id);
        return await update.ExecuteNonQueryAsync(ct) == 1;
    }

    private async Task AddHistoryAsync(Plan plan, DateOnly? newDate, CancellationToken ct)
    {
        await using var history = Command("""
            INSERT INTO future_payment_history
                (future_payment_id,user_id,action,old_planned_date,new_planned_date,importance_level)
            VALUES(@plan,@uid,@action,@planned,@next,@importance)
            """);
        history.Parameters.AddWithValue("plan", plan.Id);
        history.Parameters.AddWithValue("action", newDate == null ? "paid" : "postponed");
        history.Parameters.AddWithValue("planned", plan.Date);
        history.Parameters.AddWithValue("next", NpgsqlTypes.NpgsqlDbType.Date, (object?)newDate ?? DBNull.Value);
        history.Parameters.AddWithValue("importance", plan.Importance);
        await history.ExecuteNonQueryAsync(ct);
    }
}
