using System.Text.Json;
using System.Text.Json.Serialization;

namespace FinBudget.Api.Helpers;

// Dönüşüm sırasında yuvarlanabilecek basamakları özgün JSON değerinden kontrol ediyoruz.
internal sealed class MoneyJsonConverter : JsonConverter<decimal>
{
    public override decimal Read(ref Utf8JsonReader reader, Type type, JsonSerializerOptions options)
    {
        using var document = JsonDocument.ParseValue(ref reader);
        var token = document.RootElement;
        var amount = token.Deserialize<decimal>(options);
        var text = token.ValueKind == JsonValueKind.String ? token.GetString()! : token.GetRawText();
        var mantissa = text.AsSpan();
        var exponent = mantissa.IndexOfAny('e', 'E');
        if (exponent >= 0)
            mantissa = mantissa[..exponent];

        // NUMERIC(10,2) en fazla 10 anlamlı basamak tutar. 1.230 örneğindeki son sıfırı saymıyoruz.
        var digits = 0;
        var significant = 0;
        foreach (var c in mantissa)
        {
            if (!char.IsAsciiDigit(c) || (digits == 0 && c == '0'))
                continue;
            digits++;
            if (c != '0')
                significant = digits;
        }
        if (significant > 10)
            throw new JsonException("Amount exceeds the supported precision.");
        return amount;
    }

    public override void Write(Utf8JsonWriter writer, decimal value, JsonSerializerOptions options) =>
        writer.WriteNumberValue(value);
}
