namespace FinBudget.Api.Models;

public record FuturePaymentUpdateRequest(
    int CategoryId,
    decimal Amount,
    string ImportanceLevel,
    int PaymentMethodId
);