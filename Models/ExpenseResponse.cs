namespace FinBudget.Api.Models;

public record ExpenseResponse(
    int Id,
    int UserId,
    int CategoryId,
    decimal Amount,
    DateOnly Date,
    string? Place,
    string? Description,
    int PaymentMethodId,
    int? FuturePaymentId = null,
    int? AccountId = null, string? AccountName = null,
    int? CardId = null, string? CardName = null, int InstallmentCount = 1
);