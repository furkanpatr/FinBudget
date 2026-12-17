namespace FinBudget.Api.Models;

public record IncomeRequest(
    int IncomeCategoryId,
    [property: System.Text.Json.Serialization.JsonConverter(typeof(Helpers.MoneyJsonConverter))]
    decimal Amount,
    DateOnly Date,
    string? Description,
    int? AccountId = null,
    bool ClearSource = false
);
