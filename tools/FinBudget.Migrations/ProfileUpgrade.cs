using FinBudget.Api.Helpers;
using Npgsql;

namespace FinBudget.Migrations;

internal static class ProfileUpgrade
{
    internal static int Run(string connection, ProfileCipher cipher, bool allowConversion)
    {
        using var db = new NpgsqlConnection(connection);
        db.Open();
        using var tx = db.BeginTransaction();
        using var guard = new NpgsqlCommand("""
            SET LOCAL lock_timeout='5s';
            LOCK TABLE public.users IN SHARE ROW EXCLUSIVE MODE;
            SELECT email,profile_data FROM public.users WHERE profile_data IS NOT NULL ORDER BY id LIMIT 1
            """,db,tx);
        using (var check = guard.ExecuteReader())
            if (check.Read()) cipher.Open(check.GetString(0), check.GetFieldValue<byte[]>(1));

        var count = 0;
        while (true)
        {
            using var read = new NpgsqlCommand("""
                SELECT id,name,surname,phone,email FROM public.users
                WHERE profile_data IS NULL ORDER BY id LIMIT 200
                """,db,tx);
            var batch = new List<(int Id,AccountProfile Profile)>();
            using (var rows = read.ExecuteReader())
                while (rows.Read())
                    batch.Add((rows.GetInt32(0), new(rows.GetString(1),rows.GetString(2),
                        rows.IsDBNull(3) ? null : rows.GetString(3),rows.GetString(4))));
            if (batch.Count == 0) break;
            if (!allowConversion)
                throw new InvalidOperationException("Back up the database and explicitly enable FINBUDGET_CONVERT_PROFILES=YES.");
            foreach (var (id,profile) in batch)
            {
                var token = cipher.Exact(profile.Email);
                var data = cipher.Seal(profile);
                if (cipher.Open(token,data) != profile) throw new InvalidOperationException("Profile verification failed.");
                using var save = new NpgsqlCommand("""
                    UPDATE public.users SET name='',surname='',phone=NULL,email=@token,
                        profile_data=@data,email_lookup=@lookup WHERE id=@id AND profile_data IS NULL
                    """,db,tx);
                save.Parameters.AddWithValue("token",token);
                save.Parameters.AddWithValue("data",data);
                save.Parameters.AddWithValue("lookup",cipher.Lookup(profile.Email));
                save.Parameters.AddWithValue("id",id);
                if (save.ExecuteNonQuery()!=1) throw new InvalidOperationException("Profile update failed.");
                count++;
            }
        }
        // Old writers must never reintroduce plaintext after a successful conversion.
        using var enforce = new NpgsqlCommand("""
            ALTER TABLE public.users ALTER COLUMN profile_data SET NOT NULL,
                ALTER COLUMN email_lookup SET NOT NULL
            """,db,tx);
        enforce.ExecuteNonQuery();
        tx.Commit();
        return count;
    }
}
