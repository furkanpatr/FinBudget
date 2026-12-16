namespace FinBudget.Api.Models;

// API'ye yeni harcama ekleme veya güncelleme sırasında gelen veriyi temsil eder.
public record ExpenseRequest(
    int CategoryId,
    [property: System.Text.Json.Serialization.JsonConverter(typeof(Helpers.MoneyJsonConverter))]
    decimal Amount,
    DateOnly Date,
    string Place,
    string Description,
    int PaymentMethodId
);
