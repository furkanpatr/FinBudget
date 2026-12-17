namespace FinBudget.Api.Models;

public record IncomeResponse(
    int Id,
    int UserId,
    int IncomeCategoryId,
    decimal Amount,
    DateOnly Date,
    string? Description,
    int? AccountId = null, string? AccountName = null
);