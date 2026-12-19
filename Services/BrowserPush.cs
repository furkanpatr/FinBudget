using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.WebUtilities;
using Npgsql;

namespace FinBudget.Api.Services;

// One API instance owns the device list. No payment details or login tokens are stored here.
public sealed class PushDevices
{
    public record Device(int UserId, DateOnly? Sent)
    {
        public int Hour { get; init; } = 9;
        public bool Upcoming { get; init; } = true;
    }
    private record State(byte[] PrivateKey, Dictionary<string, Device> Devices);
    private readonly object gate = new();
    private readonly IDataProtector protector;
    private readonly string? file;
    private State state;
    private readonly string? database;
    private long version;
    public string PublicKey { get; }

    public PushDevices(IDataProtectionProvider provider, IWebHostEnvironment environment, IConfiguration config)
        : this(provider, environment, config, ManagedStorage.Resolve(config)) { }

    internal PushDevices(IDataProtectionProvider provider, IWebHostEnvironment environment, IConfiguration config, string? connection)
    {
        protector = provider.CreateProtector("FinBudget.Push.v1");
        var folder = config["Push:Directory"] ?? (environment.IsProduction() ? "/app/DataProtection-Keys" :
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "FinBudget", "push"));
        database = connection;
        if (database is null && !config.GetValue<bool>("Push:InMemory") && !environment.IsEnvironment("Testing"))
        {
            Directory.CreateDirectory(folder);
            file = Path.Combine(folder, "devices.v1.bin");
        }
        using var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        if (database != null)
        {
            using var db = new NpgsqlConnection(database);
            db.Open();
            using var init = new NpgsqlCommand("""
                INSERT INTO public.push_state(id,payload) VALUES (1,@payload)
                ON CONFLICT (id) DO NOTHING
                """, db);
            init.Parameters.AddWithValue("payload", Encode(new(key.ExportPkcs8PrivateKey(), new())));
            init.ExecuteNonQuery();
            (state, version) = Read(db);
            key.ImportPkcs8PrivateKey(state.PrivateKey, out _);
        }
        else if (File.Exists(file))
        {
            state = JsonSerializer.Deserialize<State>(protector.Unprotect(File.ReadAllBytes(file)))!;
            key.ImportPkcs8PrivateKey(state.PrivateKey, out _);
        }
        else
        {
            state = new(key.ExportPkcs8PrivateKey(), new());
            SaveFile(state);
        }
        var q = key.ExportParameters(false).Q;
        PublicKey = WebEncoders.Base64UrlEncode([4, ..q.X!, ..q.Y!]);
    }

    private byte[] Encode(State value) => protector.Protect(JsonSerializer.SerializeToUtf8Bytes(value));

    private (State Value, long Version) Read(NpgsqlConnection db, bool forUpdate = false)
    {
        using var query = new NpgsqlCommand("SELECT payload,version FROM public.push_state WHERE id=1" +
            (forUpdate ? " FOR UPDATE" : ""), db);
        using var reader = query.ExecuteReader();
        if (!reader.Read()) throw new InvalidOperationException("Missing push registry.");
        var value = JsonSerializer.Deserialize<State>(protector.Unprotect(reader.GetFieldValue<byte[]>(0)))!;
        return (value, reader.GetInt64(1));
    }

    private void SaveFile(State next)
    {
        if (file is null) return;
        File.WriteAllBytes(file+".tmp", Encode(next));
        File.Move(file+".tmp", file, true);
    }

    // Never publish data read from the caller's uncommitted transaction.
    // Only an independent connection can refresh the committed snapshot.
    private State Committed()
    {
        if (database == null) { lock (gate) return state; }
        using var db = new NpgsqlConnection(database);
        db.Open();
        lock (gate)
        {
            using var check = new NpgsqlCommand("SELECT version FROM public.push_state WHERE id=1", db);
            if (check.ExecuteScalar() is not long current || current != version)
                (state, version) = Read(db);
            return state;
        }
    }

    public Dictionary<string,Device> Snapshot(NpgsqlConnection? owner = null)
    {
        var view = database != null && owner != null ? Read(owner).Value : Committed();
        return new(view.Devices);
    }

    internal bool IsCurrent(string endpoint, Device device) =>
        Committed().Devices.GetValueOrDefault(endpoint) == device;

    private bool Mutate(NpgsqlConnection? owner, Func<Dictionary<string,Device>,bool> change)
    {
        if (database == null)
        {
            lock (gate)
            {
                var next = state with { Devices = new(state.Devices) };
                if (!change(next.Devices)) return false;
                SaveFile(next);
                state = next;
                return true;
            }
        }

        using var own = owner == null ? new NpgsqlConnection(database) : null;
        own?.Open();
        var db = owner ?? own!;
        using var tx = own?.BeginTransaction();
        var (value, revision) = Read(db, forUpdate:true);
        if (!change(value.Devices)) return false;
        using var cmd = new NpgsqlCommand("""
            UPDATE public.push_state SET payload=@payload,version=version+1
            WHERE id=1 AND version=@version
            """, db);
        cmd.Parameters.AddWithValue("payload", Encode(value));
        cmd.Parameters.AddWithValue("version", revision);
        if (cmd.ExecuteNonQuery() != 1)
            throw new InvalidOperationException("Push registry changed, retry the operation.");
        if (tx != null)
        {
            tx.Commit();
            lock (gate)
            {
                if (version <= revision) (state, version) = (value, revision + 1);
            }
        }
        return true;
    }

    public void RemoveUser(int userId, NpgsqlConnection? owner = null)
    {
        Mutate(owner, devices =>
        {
            var owned = devices.Where(item=>item.Value.UserId==userId).Select(item=>item.Key).ToArray();
            foreach (var endpoint in owned) devices.Remove(endpoint);
            return owned.Length != 0;
        });
    }

    public bool Change(string endpoint, int userId, bool remove = false, DateOnly? sent = null, int? hour = null, bool upcoming = true, NpgsqlConnection? owner = null, Device? expected = null)
    {
        return Mutate(owner, devices =>
        {
            devices.TryGetValue(endpoint, out var old);
            if (expected != null && expected != old) return false;
            if (old?.UserId != userId && (remove || sent.HasValue || hour.HasValue)) return false;
            if (!remove && old?.UserId == userId && sent is null && hour is null) return true;
            if (!remove && old?.UserId != userId && devices.Values.Count(d=>d.UserId==userId)>=10)
                return false;
            if (remove) devices.Remove(endpoint);
            else if (hour.HasValue) devices[endpoint] = old! with { Hour=hour.Value, Upcoming=upcoming };
            else if (sent.HasValue) devices[endpoint] = old! with { Sent=sent };
            else devices[endpoint] = new(userId,null);
            return true;
        });
    }

    // RFC 8292. Empty Web Push messages carry no financial data.
    public string Authorization(Uri uri, DateTimeOffset now, string? contact)
    {
        var claims = new Dictionary<string,object> {
            ["aud"]=uri.GetLeftPart(UriPartial.Authority), ["exp"]=now.AddHours(1).ToUnixTimeSeconds()
        };
        if (!string.IsNullOrWhiteSpace(contact)) claims["sub"]=contact;
        var jwt = WebEncoders.Base64UrlEncode(JsonSerializer.SerializeToUtf8Bytes(new {typ="JWT",alg="ES256"}))
            +"."+WebEncoders.Base64UrlEncode(JsonSerializer.SerializeToUtf8Bytes(claims));
        using var key = ECDsa.Create();
        key.ImportPkcs8PrivateKey(state.PrivateKey, out _);
        var signature = key.SignData(System.Text.Encoding.ASCII.GetBytes(jwt),HashAlgorithmName.SHA256,
            DSASignatureFormat.IeeeP1363FixedFieldConcatenation);
        return $"t={jwt}.{WebEncoders.Base64UrlEncode(signature)}, k={PublicKey}";
    }
}

public interface IPushDelivery
{
    Task<HttpStatusCode> SendAsync(string endpoint, CancellationToken ct);
}

public sealed class BrowserPush(PushDevices devices, IConfiguration config) : IPushDelivery, IDisposable
{
    // Do not log capability URLs or follow redirects to arbitrary hosts.
    private readonly HttpClient client = new(new SocketsHttpHandler {
        AllowAutoRedirect=false, UseCookies=false, PooledConnectionLifetime=TimeSpan.FromMinutes(10)
    }) { Timeout=TimeSpan.FromSeconds(10) };

    public static bool Allowed(string? endpoint)
    {
        if (endpoint is not {Length: >= 40 and <= 2048} ||
            !Uri.TryCreate(endpoint,UriKind.Absolute,out var uri) || uri.Scheme!="https" ||
            !uri.IsDefaultPort || uri.UserInfo!="" || uri.Fragment!="" || !uri.IsWellFormedOriginalString()) return false;
        var path=uri.AbsolutePath;
        return uri.Host switch {
            "fcm.googleapis.com" => path.StartsWith("/fcm/send/",StringComparison.Ordinal) || path.StartsWith("/wp/",StringComparison.Ordinal),
            "updates.push.services.mozilla.com" => path.StartsWith("/wpush/",StringComparison.Ordinal),
            "web.push.apple.com" => path.StartsWith("/Q",StringComparison.Ordinal) || path.Length>20,
            _ => uri.Host.EndsWith(".notify.windows.com",StringComparison.Ordinal) && path.StartsWith("/w",StringComparison.Ordinal)
        };
    }

    public async Task<HttpStatusCode> SendAsync(string endpoint, CancellationToken ct)
    {
        if (!Allowed(endpoint)) return HttpStatusCode.Gone;
        var uri = new Uri(endpoint);
        using var request = new HttpRequestMessage(HttpMethod.Post,uri);
        request.Headers.Authorization = new AuthenticationHeaderValue("vapid",
            devices.Authorization(uri,DateTimeOffset.UtcNow,config["Push:Contact"]));
        request.Headers.Add("TTL","3600");
        using var response = await client.SendAsync(request,HttpCompletionOption.ResponseHeadersRead,ct);
        return response.StatusCode;
    }
    public void Dispose() => client.Dispose();
}
