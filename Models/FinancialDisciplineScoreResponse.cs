namespace FinBudget.Api.Models;

public record FinancialDisciplineScoreResponse(
    int Score,
    int OnTimePayments,
    int LatePayments,
    int Postponements,
    int OverduePayments,
    int RawScore,
    IReadOnlyList<DisciplineEffect> Effects
);

public record DisciplineEffect(
    string Key,
    string Kind,
    string Label,
    string Priority,
    DateOnly Date,
    DateOnly DueDate,
    int Points,
    int? CorrectablePlanId = null
);