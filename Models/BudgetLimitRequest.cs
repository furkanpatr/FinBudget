namespace FinBudget.Api.Models;

public record BudgetLimitRequest(
    int CategoryId,
    [property: System.Text.Json.Serialization.JsonConverter(typeof(Helpers.MoneyJsonConverter))]
    decimal Amount,
    DateOnly Period
);
