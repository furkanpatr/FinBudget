namespace FinBudget.Api.Models;

public record FuturePaymentUpdateRequest(
    int CategoryId,
    [property: System.Text.Json.Serialization.JsonConverter(typeof(Helpers.MoneyJsonConverter))]
    decimal Amount,
    string ImportanceLevel,
    int PaymentMethodId
);
