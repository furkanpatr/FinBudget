using System.Text.Json;
using FinBudget.Api.Models;

namespace FinBudget.Api.Tests;

public class MoneyBindingTests
{
    [Theory]
    [InlineData("1.00000000000000000000000000001")]
    [InlineData("\"1.00000000000000000000000000001\"")]
    [InlineData("99999999.99000000000000000000001")]
    public void Binding_DoesNotRoundIntoValidCents(string token)
    {
        Assert.Throws<JsonException>(() => Read(token));
    }

    [Theory]
    [InlineData("1.230")]
    [InlineData("\"1.230\"")]
    [InlineData("123e-2")]
    [InlineData("1.230000000000000000000000000000000000")]
    public void Binding_PreservesEquivalentNumbers(string token)
    {
        Assert.Equal(1.23m, Read(token).Amount);
    }

    private static IncomeRequest Read(string token) =>
        JsonSerializer.Deserialize<IncomeRequest>(
            $$"""{"amount":{{token}}}""", JsonSerializerOptions.Web)!;
}
