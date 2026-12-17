using System.Globalization;
using System.Text;

namespace FinBudget.Api.Imports;

internal sealed class MerchantHistory
{
    internal record Suggestion(int CategoryId, string CategoryName, int SupportingCount, int HistoryCount);

    private readonly Dictionary<string, List<int>> categoriesByPlace = new();
    private static readonly CultureInfo Turkish = CultureInfo.GetCultureInfo("tr-TR");

    internal static string? Key(string? place)
    {
        if (string.IsNullOrWhiteSpace(place)) return null;
        var name = new StringBuilder();
        var letters = 0;
        var space = false;
        foreach (var c in place.Normalize().ToUpper(Turkish))
        {
            if (!char.IsLetterOrDigit(c))
            {
                space = name.Length > 0;
                continue;
            }
            if (space) name.Append(' ');
            space = false;
            name.Append(c);
            if (char.IsLetter(c)) letters++;
        }
        var key = name.ToString();
        return letters < 2 || key == "KART" || key.StartsWith("PLANLI ÖDEME ", StringComparison.Ordinal)
            ? null : key;
    }

    internal void Add(string place, int categoryId)
    {
        if (Key(place) is not { } key) return;
        if (!categoriesByPlace.TryGetValue(key, out var ids))
            categoriesByPlace[key] = ids = [];
        ids.Add(categoryId);
    }

    internal Suggestion? Suggest(string? key, IReadOnlyDictionary<int, string> names)
    {
        if (key == null || !categoriesByPlace.TryGetValue(key, out var ids) || ids.Count < 2)
            return null;
        var best = ids.CountBy(id => id).MaxBy(pair => pair.Value);
        return best.Value * 3 >= ids.Count * 2
            ? new(best.Key, names[best.Key], best.Value, ids.Count)
            : null;
    }
}
