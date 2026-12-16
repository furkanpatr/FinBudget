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

// Add services to the container.
// Learn more about configuring OpenAPI at https://aka.ms/aspnet/openapi
builder.Services.AddOpenApi();
builder.Services.AddProblemDetails();
// Keep JSON binding failures at HTTP 400 in Development too. Otherwise the
// exception handler turns rejected request amounts into HTTP 500 responses.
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

// JWT secret key'i uygulama ayarlarından alır.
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

// JWT Bearer authentication ayarlarını uygulamaya ekler.
builder.Services
    .AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(options =>
    {
        options.TokenValidationParameters = new TokenValidationParameters
        {
            // Token'ı üreten uygulamayı doğrular.
            ValidateIssuer = true,
            ValidIssuer = jwtIssuer,

            // Token'ın hedeflediği istemciyi doğrular.
            ValidateAudience = true,
            ValidAudience = jwtAudience,

            // Token'ın süresinin dolup dolmadığını kontrol eder.
            ValidateLifetime = true,

            // Token'ın doğru secret key ile imzalanıp imzalanmadığını kontrol eder.
            ValidateIssuerSigningKey = true,

            // JWT token'larının doğrulanmasında kullanılacak secret key.
            IssuerSigningKey = new SymmetricSecurityKey(
                Encoding.UTF8.GetBytes(jwtKey!)
            )
        };
    });

// Yetkilendirme sistemini uygulamaya ekler.
builder.Services.AddAuthorization();

var app = builder.Build();

var publication = PublicationBoundary.FromConfiguration(app.Configuration);
if (publication is not null)
{
    // The IIS out-of-process startup filter can replace the peer address before this guard.
    if (builder.WebHost.GetSetting("UseIISIntegration") is not null)
        throw new InvalidOperationException("Publication mode requires a direct Kestrel listener behind the trusted proxy.");

    app.Use(next => context => publication.InvokeAsync(context, next));
}

app.UseExceptionHandler();

app.UseRouting();
app.UseMiddleware<RequestLoggingMiddleware>();

// Gelen isteklerde kullanıcının kimliğini JWT üzerinden doğrular.
app.UseAuthentication();

// Doğrulanan kullanıcının endpoint'e erişim yetkisini kontrol eder.
app.UseAuthorization();

// Configure the HTTP request pipeline.
if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();
}

// Expense endpoint'lerini uygulamaya ekler.
app.MapExpenseEndpoints();

// Authentication işlemlerine ait endpoint'leri uygulamaya ekler.
app.MapAuthEndpoints();

// Future payment işlemlerine ait endpoint'leri uygulamaya kaydeder.
app.MapFuturePaymentEndpoints();

// Report işlemlerine ait endpoint'leri uygulamaya kaydeder.
app.MapReportEndpoints();

// Income işlemlerine ait endpoint'leri uygulamaya kaydeder.
app.MapIncomeEndpoints();

// Budget limit işlemlerine ait endpoint'leri uygulamaya kaydeder.
app.MapBudgetLimitEndpoints();

// Recurring payment işlemlerine ait endpoint'leri uygulamaya kaydeder.
app.MapRecurringPaymentEndpoints();

app.Run();

public partial class Program { }
