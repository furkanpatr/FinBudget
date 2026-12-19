namespace FinBudget.Api.Models;

public record RecurringPaymentRequest(
    int CategoryId,
    int PaymentMethodId,
    string Name,
    [property: System.Text.Json.Serialization.JsonConverter(typeof(Helpers.MoneyJsonConverter))]
    decimal Amount,
    string Frequency,
    DateOnly NextDueDate,
    string ImportanceLevel,
    string? Description,
    bool Automatic = false
);
