using System.Globalization;
using System.Text.RegularExpressions;
using FinBudget.Api.Helpers;
using Microsoft.VisualBasic.FileIO;

namespace FinBudget.Api.Imports;

public sealed class ImportFormatException(string message) : Exception(message);
public record DocumentRow(int Row, DateOnly Date, decimal Amount, string Place,
    bool IsStatement = false, int InstallmentNumber = 1, int InstallmentCount = 1,
    DateOnly? StatementDate = null, decimal? InstallmentAmount = null);
public record ParsedDocument(List<DocumentRow> Rows, List<int> ReviewLines);

public static class DocumentParser
{
    private static readonly CultureInfo Turkish = CultureInfo.GetCultureInfo("tr-TR");
    private static readonly string[] Dates = ["dd.MM.yyyy", "dd/MM/yyyy", "dd-MM-yyyy", "yyyy-MM-dd"];
    private const string DatePattern = @"\b(?:\d{2}[./-]\d{2}[./-]\d{4}|\d{4}-\d{2}-\d{2})\b";
    private const string ShortDate = @"\d{2}[./-]\d{2}[./-]\d{2}\b";
    private static readonly Regex DateToken = new(DatePattern);
    private static readonly Regex StatementLine = new(
        @"^(?<date>" + DatePattern + "|" + ShortDate + @")\s+(?<place>.+?)\s+(?<amount>[-+]?[₺\d][\d.,]*)\s*(?:TL|TRY|₺)?$",
        RegexOptions.IgnoreCase, TimeSpan.FromMilliseconds(100));
    private static readonly Regex Total = new(
        @"^(?:GENEL\s*)?TOPLAM\s*(?:TUTAR[Iİ]?)?\s*[:*₺ ]*(?:TL\s*)?([\d.,]+)\s*(?:TL|TRY|₺)?$");
    private static readonly Regex CardNumber = new(@"(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)");

    private static string Normalize(string text) =>
        text.Trim().ToUpper(Turkish).Replace('İ', 'I');

    private static bool TryDate(string value, out DateOnly date)
    {
        value = value.Trim();
        if (value.Length == 8 && Regex.IsMatch(value, "^" + ShortDate + "$"))
            value = value.Insert(6, "20");
        return DateOnly.TryParseExact(value, Dates, CultureInfo.InvariantCulture, DateTimeStyles.None, out date);
    }

    private static bool TryAmount(string value, out decimal amount)
    {
        amount = 0;
        var number = Regex.Replace(Normalize(value), @"\s*(?:TRY|TL|₺)$", "")
            .Trim().TrimStart('₺');
        if (Regex.IsMatch(number, @"^-?(?:\d{1,3}(?:\.\d{3})+|\d+),\d{1,2}$"))
            number = number.Replace(".", "").Replace(',', '.');
        if (!Regex.IsMatch(number, @"^-?\d{1,8}(?:\.\d{1,2})?$")) return false;
        return decimal.TryParse(number.TrimStart('-'), NumberStyles.AllowDecimalPoint,
            CultureInfo.InvariantCulture, out amount) && Money.IsValid(amount);
    }

    private static bool IsCredit(string text) => Regex.IsMatch(Normalize(text),
        @"\b(IADE\w*|ALACAK\w*|REFUND|CREDIT|CR|GELEN|GELIR|GIRIŞ\w*|GIRIS\w*|YATAN|TAHSILAT|INCOMING|" +
        @"KART BORCU ÖDEME\w*|KART ÖDEME\w*|ÖDEMENIZ|DEVREDEN|BAKIYE|TOPLAM)\b");

    private static bool IsDebit(string type) => Regex.IsMatch(Normalize(type),
        @"\b(B|BORÇ|BORC|DEBIT|DR|HARCAMA|ALIŞVERIŞ|SATIŞ|POS|GIDEN|ÇIKIŞ|CIKIS|OUTGOING|ÖDEME)\b");

    private static bool AmbiguousTransfer(string text) =>
        Regex.IsMatch(Normalize(text), @"\b(EFT|HAVALE|FAST|TRANSFER|VIRMAN)\b") && !IsDebit(text);

    private static void Review(ParsedDocument result, int row)
    {
        if (result.Rows.Count + result.ReviewLines.Count >= 500)
            throw new ImportFormatException("En fazla 500 işlem yükleyebilirsiniz.");
        result.ReviewLines.Add(row);
    }

    private static readonly Regex Part = new(
        @"(?<![\d./-])(?:TAKS[Iİıi]T\s*[:#]?\s*)?(?<number>\d{1,3})\s*/\s*(?<count>\d{1,3})(?![\d./-])(?:\s*\.?\s*TAKS[Iİıi]T)?",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    private static void Add(ParsedDocument result, int row, string date, string place, string amount,
        bool knownDebit = false, string part = "", bool statement = true)
    {
        if (result.Rows.Count + result.ReviewLines.Count >= 500)
            throw new ImportFormatException("En fazla 500 işlem yükleyebilirsiniz.");
        int number = 1, count = 1;
        if (statement && !string.IsNullOrWhiteSpace(part))
        {
            var match = Part.Match(part.Trim());
            if (!match.Success || match.Length != part.Trim().Length ||
                !int.TryParse(match.Groups["number"].Value, out number) ||
                !int.TryParse(match.Groups["count"].Value, out count) ||
                count is < 1 or > 120 || number < 1 || number > count)
            {
                Review(result, row);
                return;
            }
        }
        place = CardNumber.Replace(place.Trim(), "[kart]");
        if (place.Length is < 1 or > 100 || place.Any(char.IsControl) || IsCredit(place) ||
            (!knownDebit && AmbiguousTransfer(place)) ||
            !TryDate(date, out var day) || !TryAmount(amount, out var value) ||
            !Money.IsValid(value * count) || day < FinancialDate.First.AddMonths(number - 1) ||
            day > FinancialDate.Last.AddMonths(number - count))
        {
            Review(result, row);
            return;
        }
        result.Rows.Add(new(row, day.AddMonths(1 - number), value * count, place, statement,
            number, count, count > 1 ? day : null, count > 1 ? value : null));
    }

    public static ParsedDocument Csv(string text)
    {
        text = text.TrimStart('\uFEFF');
        using var parser = new TextFieldParser(new StringReader(text));
        var first = text.Split('\n', 2)[0];
        parser.SetDelimiters(first.Contains(';') ? ";" : first.Contains('\t') ? "\t" : ",");
        parser.HasFieldsEnclosedInQuotes = true;
        var headers = parser.ReadFields()?.Select(Normalize).ToArray() ?? [];
        int Find(params string[] labels) => Array.FindIndex(headers, h => labels.Contains(h));
        var date = Find("TARIH", "IŞLEM TARIHI", "DATE");
        var place = Find("AÇIKLAMA", "IŞLEM AÇIKLAMASI", "IŞYERI", "IŞ YERI", "MERCHANT", "DESCRIPTION");
        var amount = Find("BORÇ", "HARCAMA", "DEBIT", "TUTAR", "TUTAR (TL)", "IŞLEM TUTARI", "AMOUNT");
        var partColumn = Find("TAKSIT", "TAKSIT BILGISI", "TAKSIT NO/ADET", "INSTALLMENT");
        var currency = Find("PARA BIRIMI", "DÖVIZ", "CURRENCY");
        var directions = headers.Select((name, index) => (name, index))
            .Where(h => h.name is "IŞLEM TÜRÜ" or "IŞLEM TIPI" or "TYPE" or "BORÇ/ALACAK"
                or "BORÇ / ALACAK" or "B/A" or "YÖN" or "IŞLEM YÖNÜ" or "DIRECTION")
            .Select(h => h.index).ToArray();
        if (date < 0 || place < 0 || amount < 0 || headers.Distinct().Count() != headers.Length)
            throw new ImportFormatException("CSV başlığında Tarih, Açıklama ve Tutar sütunları olmalı.");
        var result = new ParsedDocument([], []);
        while (!parser.EndOfData)
        {
            var line = checked((int)parser.LineNumber);
            var fields = parser.ReadFields()!;
            if (fields.Length != headers.Length)
                throw new ImportFormatException($"CSV satırında sütun sayısı hatalı ({line}).");
            var types = directions.Select(index => Normalize(fields[index])).ToArray();
            var debit = headers[amount] is "BORÇ" or "HARCAMA" or "DEBIT" || types.Any(IsDebit);
            if ((currency >= 0 && Normalize(fields[currency]) is not ("TRY" or "TL" or "₺")) ||
                types.Any(t => IsCredit(t) || t is "A" or "+") || (types.Length > 0 && !debit))
            {
                Review(result, line);
                continue;
            }
            var marker = partColumn >= 0 ? fields[partColumn].Trim() : "";
            if (marker is "-" or "0" or "0/0" || Normalize(marker) == "PEŞIN") marker = "";
            var tags = Part.Matches(fields[place] + " " + fields[amount]);
            if (tags.Count > 1 || (tags.Count == 1 && marker.Length > 0 && tags[0].Value != marker))
            {
                Review(result, line);
                continue;
            }
            if (tags.Count == 1) marker = tags[0].Value;
            Add(result, line, fields[date], Part.Replace(fields[place], "").Trim(),
                Part.Replace(fields[amount], "").Trim(), debit, marker);
        }
        return result;
    }

    public static ParsedDocument Pdf(string text)
    {
        var result = new ParsedDocument([], []);
        var lines = text.Replace('\f', '\n').Split('\n');
        for (int i = 0; i < lines.Length; i++)
        {
            var line = lines[i].Trim();
            if (line.Length > 1024) throw new ImportFormatException("PDF satırı çok uzun.");
            if (line.Length == 0) continue;
            // Başlıklar dahil, çözülemeyen hiçbir dolu satırı sessizce atlamıyoruz.
            var tags = Part.Matches(line);
            if (tags.Count > 1) { Review(result, i + 1); continue; }
            var match = StatementLine.Match(Part.Replace(line, "").Trim());
            if (!match.Success)
            {
                Review(result, i + 1);
                continue;
            }
            var place = match.Groups["place"].Value;
            // Ek bakiye sütununu harcama tutarı olarak yorumlamayalım.
            if (Regex.IsMatch(place, @"\d[.,]\d{2}\b|\b(?:EUR|USD|GBP)\b|[€$£]", RegexOptions.IgnoreCase))
                place = "";
            Add(result, i + 1, match.Groups["date"].Value, place, match.Groups["amount"].Value, part: tags.Count == 1 ? tags[0].Value : "");
        }
        return result;
    }

    public static ParsedDocument Receipt(string text)
    {
        var lines = text.Split('\n', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries);
        var dates = DateToken.Matches(text).Select(m => m.Value).Distinct().ToArray();
        var totals = lines.Select(l => Total.Match(Normalize(l))).Where(m => m.Success)
            .Select(m => m.Groups[1].Value).Distinct().ToArray();
        var place = lines.FirstOrDefault(l => l.Count(char.IsLetter) >= 3 && !DateToken.IsMatch(l)
            && !Regex.IsMatch(Normalize(l), @"^(TARIH|SAAT|FIŞ|TOPLAM|KDV|VERGI|VKN|TCKN|TEL|KART)"));
        var result = new ParsedDocument([], []);
        if (dates.Length != 1 || totals.Length != 1 || place == null ||
            Regex.IsMatch(Normalize(text), @"\b(IADE|IPTAL|USD|EUR|GBP)\b|[$€£]"))
            throw new ImportFormatException("Fişte iş yeri, tarih ve tek bir TL toplamı okunmalı.");
        Add(result, 1, dates[0], place, totals[0], statement: false);
        return result;
    }
}
