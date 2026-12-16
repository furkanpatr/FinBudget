namespace FinBudget.Api.Models;

public record FuturePaymentRequest(
    int CategoryId,
    [property: System.Text.Json.Serialization.JsonConverter(typeof(Helpers.MoneyJsonConverter))]
    decimal Amount,
    DateOnly PlannedDate,
    string ImportanceLevel,
    int PaymentMethodId
);
