namespace FinBudget.Api.Helpers;

internal static class FinancialDate
{
    // The panel needs the months on either side of a displayed period.
    internal static readonly DateOnly First = new(2, 1, 1);
    internal static readonly DateOnly Last = new(9998, 12, 31);
    internal static bool Valid(DateOnly date) => date >= First && date <= Last;
    internal static bool Fits(DateOnly date, int count) =>
        count is >= 1 and <= 120 && Valid(date) && date <= Last.AddMonths(1 - count);
    internal static IResult Invalid() => Results.BadRequest(new {
        message = "İşlem tarihi ve varsa son taksit 0002–9998 yılları arasında olmalıdır."
    });
}
