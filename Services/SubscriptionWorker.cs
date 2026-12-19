using FinBudget.Api.Endpoints;

namespace FinBudget.Api.Services;

public sealed class SubscriptionWorker(IConfiguration configuration, ILogger<SubscriptionWorker> logger)
    : BackgroundService
{
    public Task<int> RunOnceAsync() => RecurringPaymentEndpoints.ProcessDue(configuration, null, true);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(1));
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                await RunOnceAsync();
            }
            catch (Exception ex)
            {
                logger.LogError("Subscription processing failed: {Type}", ex.GetType().Name);
            }
        }
    }
}
