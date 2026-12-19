namespace FinBudget.Api.Models;

public record ExpenseRequest(
    int CategoryId,
    [property: System.Text.Json.Serialization.JsonConverter(typeof(Helpers.MoneyJsonConverter))]
    decimal Amount,
    DateOnly Date,
    string Place,
    string? Description,
    int PaymentMethodId = 0,
    int? AccountId = null, int? CardId = null, int? InstallmentCount = null,
    bool ClearSource = false
);
