using FinBudget.Api.Helpers;
using System.Security.Cryptography;

namespace FinBudget.Api.Tests;

public class ProfileCipherTests
{
    private static ProfileCipher Create() => new(Convert.ToHexString(RandomNumberGenerator.GetBytes(32)));

    [Fact]
    public void AuthenticatedProfilesProtectAllFieldsAndRejectChanges()
    {
        var cipher=Create();
        var profile=new AccountProfile("Çağrı","Örnek","5550000000","I@example.invalid");
        var data=cipher.Seal(profile);
        var exact=cipher.Exact(profile.Email);
        Assert.NotEqual(data,cipher.Seal(profile));
        Assert.Equal(profile,cipher.Open(exact,data));
        Assert.Equal(cipher.Lookup(" i@example.invalid "),cipher.Lookup(profile.Email));
        Assert.NotEqual(cipher.Exact("i@example.invalid"),exact);
        Assert.ThrowsAny<CryptographicException>(()=>Create().Open(exact,data));
        Assert.ThrowsAny<CryptographicException>(()=>cipher.Open(cipher.Exact("other@example.invalid"),data));
        data[^1]^=1;
        Assert.ThrowsAny<CryptographicException>(()=>cipher.Open(exact,data));
    }
}
