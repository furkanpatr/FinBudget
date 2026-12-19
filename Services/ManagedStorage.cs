using System.Xml.Linq;
using Microsoft.AspNetCore.DataProtection.Repositories;
using Npgsql;

namespace FinBudget.Api.Services;

internal static class ManagedStorage
{
    public static string? Resolve(IConfiguration configuration)
    {
        var host = configuration["FINBUDGET_MANAGED_HOST"];
        if (host is null) return null;
        var options = new NpgsqlConnectionStringBuilder(configuration.GetConnectionString("DefaultConnection"));
        if (Uri.CheckHostName(host) != UriHostNameType.Dns || !host.Contains('.') ||
            !string.Equals(host, options.Host, StringComparison.OrdinalIgnoreCase) ||
            options.SslMode != SslMode.VerifyFull || options.Database != "finbudget" ||
            options.Username != "finbudget_runtime" || options.NoResetOnClose ||
            !string.IsNullOrEmpty(options.Options))
            throw new InvalidOperationException("Invalid managed FinBudget runtime connection.");

        options.MinPoolSize = 0;
        options.MaxPoolSize = Math.Clamp(options.MaxPoolSize, 4, 10);
        options.ConnectionIdleLifetime = 60;
        options.KeepAlive = 0;
        options.SearchPath = "public";
        return options.ConnectionString;
    }
}

internal sealed class PostgresKeyRepository(string connection) : IXmlRepository
{
    public IReadOnlyCollection<XElement> GetAllElements()
    {
        using var db = new NpgsqlConnection(connection);
        db.Open();
        using var query = new NpgsqlCommand("SELECT xml FROM public.protection_keys", db);
        using var reader = query.ExecuteReader();
        var elements = new List<XElement>();
        while (reader.Read()) elements.Add(XElement.Parse(reader.GetString(0)));
        return elements;
    }

    public void StoreElement(XElement element, string friendlyName)
    {
        using var db = new NpgsqlConnection(connection);
        db.Open();
        using var cmd = new NpgsqlCommand(
            "INSERT INTO public.protection_keys(name, xml) VALUES (@name,@xml)", db);
        cmd.Parameters.AddWithValue("name", friendlyName);
        cmd.Parameters.AddWithValue("xml", element.ToString(SaveOptions.DisableFormatting));
        cmd.ExecuteNonQuery();
    }
}
