namespace FinBudget.Api.Helpers;

internal static class PasswordPolicy
{
    // Existing credentials are checked as issued. Only newly chosen passwords use this rule.
    internal const string Message = "Şifre 12–256 karakter olmalı.";
    internal static bool Accepts(string? password) =>
        password is { Length: >= 12 and <= 256 } && !string.IsNullOrWhiteSpace(password);
}
