namespace FinBudget.Api.Helpers;

internal static class Money
{
    public const string ValidationMessage =
        "Tutar 0,01 ile 99.999.999,99 arasında ve tam kuruş cinsinden olmalıdır. " +
        "Kategori ve varsa ödeme yöntemi kimlikleri pozitif olmalıdır.";

    public static bool IsValid(decimal amount) =>
        amount is >= 0.01m and <= 99_999_999.99m && decimal.Round(amount, 2) == amount;
}
