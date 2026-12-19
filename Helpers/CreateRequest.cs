using System.Security.Cryptography;
using System.Text.Json;
using Npgsql;

namespace FinBudget.Api.Helpers;

internal sealed class CreateRequest(int userId, string path, string message)
{
    private Guid key;
    private byte[]? fingerprint;

    public IResult Created(int id) => Results.Created($"{path}/{id}", new { id, message });

    public async Task<IResult?> CheckAsync<T>(HttpRequest request, T body, NpgsqlTransaction tx)
    {
        if (!request.Headers.TryGetValue("Idempotency-Key", out var values))
            return null;

        if (values.Count != 1 || !Guid.TryParseExact(values[0], "D", out key) || key == Guid.Empty)
            return Results.BadRequest(new { message = "İşlem anahtarı geçersiz." });

        fingerprint = SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new { path, body }));
        // Acquire the lock before taking the SELECT snapshot under READ COMMITTED.
        // The full key, not the lock hash, identifies the original request.
        await using var gate = new NpgsqlCommand(
            "SELECT pg_advisory_xact_lock(@owner, hashtext(@key::uuid::text))", tx.Connection, tx);
        gate.Parameters.AddWithValue("owner", userId);
        gate.Parameters.AddWithValue("key", key);
        await gate.ExecuteNonQueryAsync(request.HttpContext.RequestAborted);

        await using var lookup = new NpgsqlCommand("""
            SELECT resource_id, fingerprint FROM public.create_requests
            WHERE user_id=@owner AND request_key=@key
            """, tx.Connection, tx);
        lookup.Parameters.AddWithValue("owner", userId);
        lookup.Parameters.AddWithValue("key", key);
        await using var reader = await lookup.ExecuteReaderAsync();
        if (!await reader.ReadAsync()) return null;
        if (!reader.GetFieldValue<byte[]>(1).SequenceEqual(fingerprint))
            return Results.Conflict(new { message = "Bu işlem anahtarı farklı bir kayıt için kullanılmış." });
        request.HttpContext.Items[Middleware.FeatureUsageMiddleware.Replay] = true;
        return Created(reader.GetInt32(0));
    }

    public async Task<IResult> CommitAsync(NpgsqlTransaction tx, int id)
    {
        if (fingerprint is not null)
        {
            await using var save = new NpgsqlCommand("""
                INSERT INTO public.create_requests (user_id, request_key, fingerprint, resource_id)
                VALUES (@owner, @key, @fingerprint, @id)
                """, tx.Connection, tx);
            save.Parameters.AddWithValue("owner", userId);
            save.Parameters.AddWithValue("key", key);
            save.Parameters.AddWithValue("fingerprint", fingerprint);
            save.Parameters.AddWithValue("id", id);
            await save.ExecuteNonQueryAsync();
        }
        await tx.CommitAsync();
        return Created(id);
    }
}
