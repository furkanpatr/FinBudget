namespace PersonalFinanceTracker.Api.Models;

public record FuturePaymentRequest(
    int CategoryId,
    decimal Amount,
    DateOnly PlannedDate,
    string ImportanceLevel,
    int PaymentMethodId
);