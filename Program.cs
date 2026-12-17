using FinBudget.Api.Endpoints;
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

var certificatePath = "/run/secrets/dataprotection.pfx";
var passwordPath = "/run/secrets/dp_cert_password";

if (builder.Environment.IsProduction() && !File.Exists(certificatePath))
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

    builder.Services.AddDataProtection()
        .PersistKeysToFileSystem(
            new DirectoryInfo("/app/DataProtection-Keys")
        )
        .ProtectKeysWithCertificate(certificate);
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
app.UseMiddleware<RequestLoggingMiddleware>();
app.UseAuthentication();
app.UseAuthorization();

if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();
}

app.MapPaymentSourceEndpoints();
app.MapExpenseEndpoints();
app.MapExpenseImportEndpoints();
app.MapAuthEndpoints();
app.MapFuturePaymentEndpoints();
app.MapReportEndpoints();
app.MapDashboardEndpoints();
app.MapIncomeEndpoints();
app.MapBudgetLimitEndpoints();
app.MapRecurringPaymentEndpoints();

app.Run();

public partial class Program { }
