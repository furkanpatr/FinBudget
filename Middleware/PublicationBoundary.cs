using System.Net;
using System.Net.Sockets;

namespace FinBudget.Api.Middleware;

public sealed class PublicationBoundary
{
    private readonly string _host;
    private readonly string _hostWithHttpsPort;
    private readonly IPAddress _trustedProxy;

    private PublicationBoundary(string host, IPAddress trustedProxy)
    {
        _host = host;
        _hostWithHttpsPort = host + ":443";
        _trustedProxy = NormalizeAddress(trustedProxy);
    }

    public static PublicationBoundary? FromConfiguration(IConfiguration configuration)
    {
        var section = configuration.GetSection("Publication");
        if (!section.Exists())
            return null;
        if (section.Value is not null || !bool.TryParse(section["Enabled"], out var publish))
            throw new InvalidOperationException("Publication:Enabled must be true or false.");
        if (!publish)
            return null;

        // ASP.NET Core aksi halde yönlendirme başlıklarını bu kontrolden önce işleyebilir.
        if (string.Equals(configuration["ForwardedHeaders_Enabled"], "true", StringComparison.OrdinalIgnoreCase)
            || string.Equals(configuration["ASPNETCORE_FORWARDEDHEADERS_ENABLED"], "true", StringComparison.OrdinalIgnoreCase)
            || string.Equals(Environment.GetEnvironmentVariable("ASPNETCORE_FORWARDEDHEADERS_ENABLED"),
                "true", StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidOperationException(
                "Automatic forwarded headers are incompatible with the FinBudget publication boundary.");
        }

        var host = section.GetSection("Host");
        if (host.Value is not { } hostname || host.GetChildren().Any() || !IsDnsHost(hostname))
            throw new InvalidOperationException("Publication:Host must be a single DNS hostname.");

        var proxy = section.GetSection("TrustedProxy");
        if (proxy.Value is not { } proxyAddress
            || proxy.GetChildren().Any()
            || !proxyAddress.All(c => char.IsAsciiHexDigit(c) || c == '.' || c == ':')
            || !IPAddress.TryParse(proxyAddress, out var address)
            || (address.AddressFamily == AddressFamily.InterNetwork && proxyAddress != address.ToString())
            || NormalizeAddress(address).Equals(IPAddress.Any)
            || address.Equals(IPAddress.IPv6Any)
            || NormalizeAddress(address).Equals(IPAddress.Broadcast))
        {
            throw new InvalidOperationException("Publication:TrustedProxy must be a single proxy IP address.");
        }

        return new PublicationBoundary(hostname, address);
    }

    public Task InvokeAsync(HttpContext context, RequestDelegate next)
    {
        var peer = context.Connection.RemoteIpAddress;
        var host = context.Request.Headers.Host;
        var forwardedProto = context.Request.Headers["X-Forwarded-Proto"];
        if (peer is null
            || !_trustedProxy.Equals(NormalizeAddress(peer))
            || host.Count != 1
            || !(string.Equals(host[0], _host, StringComparison.OrdinalIgnoreCase)
                || string.Equals(host[0], _hostWithHttpsPort, StringComparison.OrdinalIgnoreCase))
            || forwardedProto.Count != 1
            || !string.Equals(forwardedProto[0], "https", StringComparison.OrdinalIgnoreCase))
        {
            context.Response.StatusCode = StatusCodes.Status400BadRequest;
            return Task.CompletedTask;
        }

        // Only the validated TLS proxy may supply the client address. NGINX overwrites this header.
        if (context.Request.Headers.TryGetValue("X-Real-IP", out var source) &&
            source.Count == 1 && IPAddress.TryParse(source[0], out var client))
            context.Items[typeof(PublicationBoundary)] = NormalizeAddress(client);
        context.Request.Scheme = "https";
        return next(context);
    }

    private static bool IsDnsHost(string host) =>
        host.Length <= 253 && !IPAddress.TryParse(host, out _) && host.Split('.').All(label =>
            label.Length is > 0 and <= 63
            && char.IsAsciiLetterOrDigit(label[0])
            && char.IsAsciiLetterOrDigit(label[^1])
            && label.All(c => char.IsAsciiLetterOrDigit(c) || c == '-'));

    private static IPAddress NormalizeAddress(IPAddress address) =>
        address.IsIPv4MappedToIPv6 ? address.MapToIPv4() : address;
}
