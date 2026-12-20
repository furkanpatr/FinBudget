using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace FinBudget.Api.Helpers;

internal sealed record AccountProfile(string Name, string Surname, string? Phone, string Email);

internal sealed class ProfileCipher
{
    private readonly byte[] encryptionKey;
    private readonly byte[] lookupKey;

    internal ProfileCipher(string? hex)
    {
        if (hex is not { Length: 64 } || !hex.All(char.IsAsciiHexDigit))
            throw new InvalidOperationException("FINBUDGET_PROFILE_KEY requires 32 random bytes encoded as hex.");
        var key = Convert.FromHexString(hex);
        encryptionKey = HKDF.DeriveKey(HashAlgorithmName.SHA256, key, 32, info: "FinBudget/profile/v1"u8.ToArray());
        lookupKey = HKDF.DeriveKey(HashAlgorithmName.SHA256, key, 32, info: "FinBudget/lookup/v1"u8.ToArray());
        CryptographicOperations.ZeroMemory(key);
    }

    // Match lower(... COLLATE "C") without applying Turkish or Unicode case folding.
    internal static string Normalize(string email) =>
        new(email.Trim().Select(c => c is >= 'A' and <= 'Z' ? char.ToLowerInvariant(c) : c).ToArray());
    private string Mac(string value) =>
        Convert.ToHexString(HMACSHA256.HashData(lookupKey, Encoding.UTF8.GetBytes(value)));
    internal string Exact(string email) => "p1:" + Mac("exact:" + email);
    internal string Lookup(string email) => Mac("lookup:" + Normalize(email));

    internal byte[] Seal(AccountProfile profile)
    {
        var plain = JsonSerializer.SerializeToUtf8Bytes(profile, JsonSerializerOptions.Web);
        try
        {
            var data = new byte[28 + plain.Length];
            RandomNumberGenerator.Fill(data.AsSpan(0,12));
            using var aes = new AesGcm(encryptionKey, 16);
            aes.Encrypt(data.AsSpan(0,12), plain, data.AsSpan(28), data.AsSpan(12,16),
                Encoding.ASCII.GetBytes(Exact(profile.Email)));
            return data;
        }
        finally { CryptographicOperations.ZeroMemory(plain); }
    }

    internal AccountProfile Open(string exact, byte[] data)
    {
        if (data.Length <= 28) throw new CryptographicException();
        var plain = new byte[data.Length - 28];
        try
        {
            using var aes = new AesGcm(encryptionKey, 16);
            aes.Decrypt(data.AsSpan(0,12), data.AsSpan(28), data.AsSpan(12,16), plain,
                Encoding.ASCII.GetBytes(exact));
            return JsonSerializer.Deserialize<AccountProfile>(plain, JsonSerializerOptions.Web)
                ?? throw new CryptographicException();
        }
        finally { CryptographicOperations.ZeroMemory(plain); }
    }
}
