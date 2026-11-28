namespace FinBudget.Api.Models;

public record FuturePaymentPostponeRequest(
    DateOnly NewPlannedDate
);