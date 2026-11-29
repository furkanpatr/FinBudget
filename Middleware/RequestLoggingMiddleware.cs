using System.Diagnostics;
using Microsoft.AspNetCore.Routing;

namespace FinBudget.Api.Middleware;

public class RequestLoggingMiddleware
{
    private readonly RequestDelegate _next;
    private readonly ILogger<RequestLoggingMiddleware> _logger;

    public RequestLoggingMiddleware(
        RequestDelegate next,
        ILogger<RequestLoggingMiddleware> logger)
    {
        _next = next;
        _logger = logger;
    }

    public async Task InvokeAsync(HttpContext context)
    {
        var stopwatch = Stopwatch.StartNew();
        var statusCode = 500;

        try
        {
            await _next(context);
            statusCode = context.Response.StatusCode;
        }
        finally
        {
            stopwatch.Stop();

            var endpoint =
                (context.GetEndpoint() as RouteEndpoint)
                ?.RoutePattern.RawText ?? "Unmatched";

            _logger.LogInformation(
                "HTTP {Method} {Endpoint} responded {StatusCode} in {ElapsedMilliseconds} ms. TraceId: {TraceId}",
                context.Request.Method,
                endpoint,
                statusCode,
                stopwatch.Elapsed.TotalMilliseconds,
                Activity.Current?.TraceId.ToString()
                    ?? context.TraceIdentifier
            );
        }
    }
}
