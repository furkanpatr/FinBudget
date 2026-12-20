using System.Net;
using System.Net.Mail;
using System.Text;

namespace FinBudget.Api.Middleware;

internal static class PrivacyContact
{
    internal static string Render(string template, string email, string? controller=null, string? addressForRequests=null)
    {
        const string marker = "<!--privacy-contact-->";
        if (!template.Contains(marker, StringComparison.Ordinal))
            throw new InvalidOperationException("Privacy contact marker missing.");
        if (email.Length > 254 || email.Any(c => char.IsControl(c) || char.IsWhiteSpace(c))
            || !MailAddress.TryCreate(email, out var address) || address.Address != email
            || !address.Host.Contains('.') || Uri.CheckHostName(address.Host) != UriHostNameType.Dns)
            throw new InvalidOperationException("Invalid FINBUDGET_PRIVACY_EMAIL.");

        var href = Uri.EscapeDataString(address.User) + "@" + address.Host;
        var link = $"<a href=\"mailto:{WebUtility.HtmlEncode(href)}\">{WebUtility.HtmlEncode(email)}</a>";
        var identity = string.IsNullOrWhiteSpace(controller) || string.IsNullOrWhiteSpace(addressForRequests)
            ? "<p>Bu kurulumda veri sorumlusu ve yazılı başvuru adresi henüz tanımlanmadı. Gerçek kişisel veya finansal bilgi girme.</p>"
            : $"<p>Veri sorumlusu <strong>{WebUtility.HtmlEncode(controller)}</strong></p><p>Yazılı başvuru adresi <strong>{WebUtility.HtmlEncode(addressForRequests)}</strong></p>";
        return template.Replace(marker, identity + $"<p>Kişisel verilerinle ilgili başvurularını sistemde kayıtlı e-posta hesabından {link} adresine gönderebilirsin. Şifreni, kurtarma kodunu veya finansal kayıtlarını e-postaya ekleme.</p>");
    }

    public static void Configure(WebApplication app)
    {
        var email = app.Configuration["FINBUDGET_PRIVACY_EMAIL"];
        if (string.IsNullOrEmpty(email)) return;
        var template = File.ReadAllText(Path.Combine(app.Environment.WebRootPath, "privacy.html"));
        var page = Encoding.UTF8.GetBytes(Render(template, email,
            app.Configuration["FINBUDGET_CONTROLLER"],app.Configuration["FINBUDGET_CONTACT_ADDRESS"]));
        app.Use(async (context, next) =>
        {
            var request = context.Request;
            if (request.Path != "/privacy.html" || !(HttpMethods.IsGet(request.Method) || HttpMethods.IsHead(request.Method)))
            {
                await next(context);
                return;
            }
            context.Response.ContentType = "text/html; charset=utf-8";
            context.Response.Headers.CacheControl = "no-store";
            context.Response.ContentLength = page.Length;
            if (HttpMethods.IsGet(request.Method))
                await context.Response.Body.WriteAsync(page, context.RequestAborted);
        });
    }
}
