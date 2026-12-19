using FinBudget.Api.Endpoints;
using FinBudget.Api.Services;
using Microsoft.AspNetCore.RateLimiting;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.IdentityModel.Tokens;
using System.Text;
using Microsoft.AspNetCore.DataProtection;
using System.Security.Cryptography.X509Certificates;
using FinBudget.Api.Middleware;
using Npgsql;

var builder = WebApplication.CreateBuilder(args);
if (Environment.GetEnvironmentVariable("FINBUDGET_DB_PASSWORD") is { } dbPassword)
{
    if (string.IsNullOrEmpty(dbPassword) ||
        builder.Configuration.GetConnectionString("DefaultConnection") is not { } connection)
        throw new InvalidOperationException("Database service configuration is incomplete.");

    builder.Configuration["ConnectionStrings:DefaultConnection"] =
        new NpgsqlConnectionStringBuilder(connection) { Password = dbPassword }.ConnectionString;
}

builder.Logging.ClearProviders();
builder.Logging.AddJsonConsole(options =>
{
    options.TimestampFormat = "yyyy-MM-ddTHH:mm:ss.fffZ";
    options.UseUtcTimestamp = true;
    options.IncludeScopes = false;
});

builder.Services.AddOpenApi();
builder.Services.AddProblemDetails();

// Geçersiz tutar içeren istekler geliştirme ortamında da 500 yerine 400 dönsün.
builder.Services.Configure<RouteHandlerOptions>(options => options.ThrowOnBadRequest = false);

var managed = ManagedStorage.Resolve(builder.Configuration);
if (managed != null)
    builder.Configuration["ConnectionStrings:DefaultConnection"] = managed;
var certificatePath = "/run/secrets/dataprotection.pfx";
var passwordPath = "/run/secrets/dp_cert_password";

if ((builder.Environment.IsProduction() || managed != null) && !File.Exists(certificatePath))
{
    throw new InvalidOperationException(
        "Production ortaminda Data Protection sertifikasi bulunamadi."
    );
}

if (File.Exists(certificatePath))
{
    var certificatePassword =
        File.ReadAllText(passwordPath).TrimEnd('\r', '\n');

    var certificate = X509CertificateLoader.LoadPkcs12FromFile(
        certificatePath,
        certificatePassword,
        X509KeyStorageFlags.EphemeralKeySet
    );

    if (!certificate.HasPrivateKey)
    {
        throw new InvalidOperationException(
            "Data Protection sertifikasinin ozel anahtari bulunamadi."
        );
    }

    var protection = builder.Services.AddDataProtection().ProtectKeysWithCertificate(certificate);
    if (managed == null)
        protection.PersistKeysToFileSystem(new DirectoryInfo("/app/DataProtection-Keys"));
    else
        protection.SetApplicationName("FinBudget").AddKeyManagementOptions(options =>
            options.XmlRepository = new PostgresKeyRepository(managed));
}

var jwtKey = builder.Configuration["Jwt:Key"];

if (string.IsNullOrWhiteSpace(jwtKey) ||
    Encoding.UTF8.GetByteCount(jwtKey) < 32)
{
    throw new InvalidOperationException(
        "JWT secret key en az 32 byte olmalıdır."
    );
}

var jwtIssuer = builder.Configuration["Jwt:Issuer"];
var jwtAudience = builder.Configuration["Jwt:Audience"];

if (string.IsNullOrWhiteSpace(jwtIssuer) ||
    string.IsNullOrWhiteSpace(jwtAudience))
{
    throw new InvalidOperationException(
        "JWT Issuer ve Audience değerleri boş olamaz."
    );
}

builder.Services
    .AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(options =>
    {
        options.Events = new JwtBearerEvents { OnTokenValidated = RecoveryEndpoints.ValidateCredential };
        options.TokenValidationParameters = new TokenValidationParameters
        {
            ValidateIssuer = true,
            ValidIssuer = jwtIssuer,
            ValidateAudience = true,
            ValidAudience = jwtAudience,
            ValidateLifetime = true,
            ValidateIssuerSigningKey = true,
            IssuerSigningKey = new SymmetricSecurityKey(
                Encoding.UTF8.GetBytes(jwtKey!)
            )
        };
    });

builder.Services.AddAuthorization();
builder.Services.AddSingleton<FeatureUsage>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<FeatureUsage>());

if (managed == null)
    builder.Services.AddHostedService<SubscriptionWorker>();
builder.Services.AddSingleton<PushDevices>();
builder.Services.AddSingleton<IPushDelivery,BrowserPush>();
builder.Services.AddSingleton<PushScheduler>();
builder.Services.AddHostedService(sp=>sp.GetRequiredService<PushScheduler>());
builder.Services.AddRateLimiter(options=>{
    options.RejectionStatusCode=429;
    options.OnRejected = async (context,ct) =>
    {
        if (context.Lease.TryGetMetadata(MetadataName.RetryAfter, out var wait))
            context.HttpContext.Response.Headers.RetryAfter = Math.Ceiling(wait.TotalSeconds).ToString("0");
        await context.HttpContext.Response.WriteAsJsonAsync(new { message = "Çok fazla deneme. Biraz bekleyip tekrar dene." },ct);
    };
    foreach (var (name, limit) in new[] { ("login", 12), ("register", 6), ("recovery", 5), ("account-data", 5) })
    {
        options.AddPolicy(name, context => RateLimitPartition.GetFixedWindowLimiter(
            (name, (context.Items[typeof(PublicationBoundary)] as System.Net.IPAddress ?? context.Connection.RemoteIpAddress)?.MapToIPv6().ToString() ?? "local"),
            _ => new FixedWindowRateLimiterOptions { PermitLimit = limit, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
    }
    options.AddPolicy("import-preview", context => RateLimitPartition.GetFixedWindowLimiter(
        context.User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value ?? "anonymous",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 10, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
    options.AddFixedWindowLimiter("usage-views",limit=>{
        limit.PermitLimit=600;
        limit.Window=TimeSpan.FromMinutes(1);
        limit.QueueLimit=0;
    });
    options.AddFixedWindowLimiter("push-test",limit=>{
        limit.PermitLimit=10;
        limit.Window=TimeSpan.FromMinutes(1);
    });
});
var app = builder.Build();

var publication = PublicationBoundary.FromConfiguration(app.Configuration);
if (publication is not null)
{
    // IIS, bağlantının kaynak adresini denetimden önce değiştirebilir.
    if (builder.WebHost.GetSetting("UseIISIntegration") is not null)
        throw new InvalidOperationException("Publication mode requires a direct Kestrel listener behind the trusted proxy.");

    app.Use(next => context => publication.InvokeAsync(context, next));
}

app.UseExceptionHandler();

app.UseDefaultFiles();
app.UseStaticFiles(new StaticFileOptions
{
    OnPrepareResponse = context => context.Context.Response.Headers.CacheControl = "no-cache"
});
app.UseRouting();
app.UseAuthentication();
app.UseRateLimiter();
app.UseWhen(ctx => !ctx.Request.Path.StartsWithSegments("/api/usage"),
    branch => branch.UseMiddleware<RequestLoggingMiddleware>());
app.UseAuthorization();
app.UseMiddleware<FeatureUsageMiddleware>();

// No cookie, bearer token, client identifier or arbitrary event properties required.
app.MapPost("/api/usage/view", (HttpRequest request, FeatureUsage counters) =>
{
    if (request.Headers["Sec-Fetch-Site"].ToString() is not ("" or "same-origin") ||
        request.QueryString.HasValue || request.ContentLength is > 0 ||
        request.Headers.ContainsKey("Transfer-Encoding")) return Results.BadRequest();
    var key = request.Headers["X-FinBudget-View"].ToString() switch
    {
        "panel" => "view_overview",
        "budgets" => "view_budgets",
        "discipline" => "view_discipline",
        "settings" => "view_settings",
        _ => null
    };
    if (key == null) return Results.BadRequest();
    if (FeatureUsageMiddleware.Allowed(request)) counters.Count(key);
    return Results.NoContent();
}).RequireRateLimiting("usage-views");

if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();
}

app.MapPaymentSourceEndpoints();
app.MapExpenseEndpoints();
app.MapExpenseImportEndpoints();
app.MapAuthEndpoints();
app.MapDeviceSessions();
app.MapRecoveryEndpoints();
app.MapAccountDataEndpoints();
app.MapSavingsEndpoints();
app.MapPushEndpoints();
app.MapFuturePaymentEndpoints();
app.MapReportEndpoints();
app.MapDashboardEndpoints();
app.MapIncomeEndpoints();
app.MapBudgetLimitEndpoints();
app.MapRecurringPaymentEndpoints();

app.Run();

public partial class Program { }
