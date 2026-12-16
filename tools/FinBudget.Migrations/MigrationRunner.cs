using DbUp;
using DbUp.Engine;
using DbUp.Builder;
using DbUp.Postgresql;
using Npgsql;

namespace FinBudget.Migrations;

internal static class MigrationRunner
{
    private const string CurrentPrefix = "FinBudget.Migrations.";
    private const string LegacyPrefix = "PersonalFinanceTracker.Migrations.";
    // Verified against the manifest produced from the parent of commit 612e180.
    private static readonly string[] HistoricalFiles =
    [
        "001_initial_schema.sql",
        "002_seed_reference_data.sql",
        "003_recurring_payment_schedule_day.sql"
    ];
    private const long LockKey = 0x46494E4255444745; // "FINBUDGE"

    internal static IReadOnlyList<SqlScript> LoadScripts()
    {
        var assembly = typeof(MigrationRunner).Assembly;
        return assembly.GetManifestResourceNames()
            .Where(name => name.EndsWith(".sql", StringComparison.Ordinal))
            .Order(StringComparer.Ordinal)
            .Select(name =>
            {
                using var stream = assembly.GetManifestResourceStream(name)!;
                using var reader = new StreamReader(stream);
                return new SqlScript(name, reader.ReadToEnd());
            })
            .ToArray();
    }

    internal static DatabaseUpgradeResult Run(
        string connectionString, IReadOnlyList<SqlScript>? scripts = null)
    {
        scripts ??= LoadScripts();
        var expectedNames = scripts.Select(script => script.Name).ToArray();
        if (!expectedNames.Take(HistoricalFiles.Length)
                .SequenceEqual(HistoricalFiles.Select(file => CurrentPrefix + file)) ||
            !expectedNames.SequenceEqual(expectedNames.Order(StringComparer.Ordinal)) ||
            expectedNames.Distinct(StringComparer.Ordinal).Count() != expectedNames.Length ||
            expectedNames.Any(name => !name.StartsWith(CurrentPrefix, StringComparison.Ordinal)))
            throw new InvalidOperationException("Migration script manifest is unexpected; no changes applied.");

        // All SQL (including the unqualified ALTER in 003) and the DbUp journal
        // must resolve in public, regardless of the role's configured search path.
        var options = new NpgsqlConnectionStringBuilder(connectionString)
        {
            SearchPath = "public"
        };

        // Keep a separate physical session for the database-scoped lock, covering
        // history inspection, DbUp's transactions, and journal writes.
        var lockOptions = new NpgsqlConnectionStringBuilder(options.ConnectionString)
        {
            Pooling = false
        };
        using var lockConnection = new NpgsqlConnection(lockOptions.ConnectionString);
        lockConnection.Open();
        using var lockCommand = new NpgsqlCommand("SELECT pg_try_advisory_lock(@key)", lockConnection);
        lockCommand.Parameters.AddWithValue("key", LockKey);
        if (!(bool)lockCommand.ExecuteScalar()!)
            throw new InvalidOperationException("Another migration runner holds the database lock; no changes applied.");

        var relations = ReadPublicRelations(lockConnection);
        var history = relations.Contains("schemaversions")
            ? ReadHistory(lockConnection)
            : Array.Empty<string>();

        var effectiveScripts = MatchHistory(scripts, history);
        VerifySchema(lockConnection, relations, history.Length);

        // An applied legacy resource keeps its original name in this run's script
        // catalog, so DbUp recognizes it. Unapplied scripts use the stable current
        // names. Do not mark scripts as executed or rewrite any existing journal row.
        return BuildEngine(options.ConnectionString, effectiveScripts).PerformUpgrade();
    }

    private static UpgradeEngine BuildEngine(string connectionString, IEnumerable<SqlScript> scripts)
    {
        var builder = DeployChanges.To
            .PostgresqlDatabase(connectionString, "public")
            .WithScripts(scripts)
            .WithTransactionPerScript()
            .LogToConsole();
        builder.Configure(config => config.ScriptExecutor = new ExistingSchemaExecutor(config));
        return builder.Build();
    }

    // The default CREATE SCHEMA IF NOT EXISTS requires database-level CREATE
    // even when public already exists. Provisioning owns schema creation.
    private sealed class ExistingSchemaExecutor(UpgradeConfiguration config)
        : PostgresqlScriptExecutor(() => config.ConnectionManager, () => config.Log,
            "public", () => config.VariablesEnabled, config.ScriptPreprocessors, () => config.Journal)
    {
        protected override string GetVerifySchemaSql(string schema) =>
            "SELECT 'public'::regnamespace";
    }

    private static IReadOnlyList<SqlScript> MatchHistory(
        IReadOnlyList<SqlScript> scripts, string[] history)
    {
        if (history.Length > scripts.Count)
            throw InvalidJournal();

        var effective = new List<SqlScript>(scripts.Count);
        var currentSeen = false;
        for (var i = 0; i < scripts.Count; i++)
        {
            var script = scripts[i];
            var legacyName = i < HistoricalFiles.Length ? LegacyPrefix + HistoricalFiles[i] : null;
            if (i < history.Length)
            {
                if (history[i] == script.Name)
                {
                    currentSeen = true;
                }
                else if (!currentSeen && legacyName is not null && history[i] == legacyName)
                {
                    script = new SqlScript(legacyName, script.Contents);
                }
                else
                {
                    throw InvalidJournal();
                }
            }

            effective.Add(script);
        }

        return effective;
    }

    // DbUp PostgreSQL 7.0.1 uses these columns. Read in actual application order
    // (not DbUp's alphabetical GetExecutedScripts order) to detect invalid history.
    private static string[] ReadHistory(NpgsqlConnection connection)
    {
        using var command = new NpgsqlCommand("""
            SELECT scriptname FROM public.schemaversions ORDER BY schemaversionsid
            """, connection);
        using var reader = command.ExecuteReader();
        var history = new List<string>();
        while (reader.Read())
            history.Add(reader.GetString(0));
        return history.ToArray();
    }

    private static InvalidOperationException InvalidJournal() =>
        new("Migration journal is not a contiguous known legacy/current history; no changes applied.");

    private static HashSet<string> ReadPublicRelations(NpgsqlConnection connection)
    {
        using var command = new NpgsqlCommand("""
            SELECT c.relname FROM pg_catalog.pg_class c
            JOIN pg_catalog.pg_namespace n ON c.relnamespace = n.oid
            WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
            """, connection);
        using var reader = command.ExecuteReader();
        var result = new HashSet<string>(StringComparer.Ordinal);
        while (reader.Read())
            result.Add(reader.GetString(0));
        return result;
    }

    // A matching journal is necessary, but an unjournaled or incompatible schema
    // must not be silently adopted. These checks cover the known 001–003 shape.
    private static void VerifySchema(NpgsqlConnection connection, HashSet<string> relations, int applied)
    {
        relations.Remove("schemaversions");
        if (applied == 0)
        {
            if (relations.Count != 0)
                throw InvalidSchema();
            return;
        }

        string[] baseTables =
        [
            "users", "categories", "payment_methods", "income_categories", "expenses",
            "incomes", "budget_limits", "recurring_payments", "future_payments",
            "future_payment_history"
        ];
        if (!baseTables.All(relations.Contains))
            throw InvalidSchema();

        // Validate the key baseline objects and the exact 003 boundary. Extra
        // unrelated tables in an already-journaled database are not a problem.
        using var command = new NpgsqlCommand("""
            SELECT
                (SELECT count(*) FROM pg_catalog.pg_constraint c
                 JOIN pg_catalog.pg_class t ON t.oid = c.conrelid
                 JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
                 WHERE n.nspname = 'public' AND t.relname = ANY(@tables)
                   AND c.contype = 'p' AND c.convalidated) = @table_count,
                EXISTS (
                    SELECT 1 FROM pg_catalog.pg_index
                    WHERE indexrelid = to_regclass('public.ux_future_payments_recurring_original_due_date')
                      AND indrelid = 'public.future_payments'::regclass
                      AND indisunique AND indisvalid AND indimmediate
                      AND indnkeyatts = 2
                      AND pg_get_indexdef(indexrelid, 1, true) = 'recurring_payment_id'
                      AND pg_get_indexdef(indexrelid, 2, true) = 'original_due_date'
                      AND pg_get_expr(indpred, indrelid, true) = 'recurring_payment_id IS NOT NULL'
                ),
                EXISTS (
                    SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = 'recurring_payments'
                      AND column_name = 'next_due_date' AND data_type = 'date'
                ),
                EXISTS (
                    SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = 'recurring_payments'
                      AND column_name = 'schedule_day'
                ),
                EXISTS (
                    SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = 'recurring_payments'
                      AND column_name = 'schedule_day' AND data_type = 'smallint' AND is_nullable = 'NO'
                ) AND EXISTS (
                    SELECT 1 FROM pg_catalog.pg_constraint
                    WHERE conrelid = 'public.recurring_payments'::regclass
                      AND conname = 'ck_recurring_payments_schedule_day' AND contype = 'c' AND convalidated
                ),
                EXISTS (
                    SELECT 1 FROM pg_catalog.pg_constraint
                    WHERE conrelid = 'public.incomes'::regclass
                      AND conname = 'ck_incomes_amount' AND contype = 'c' AND convalidated
                )
            """, connection);
        command.Parameters.AddWithValue("tables", baseTables);
        command.Parameters.AddWithValue("table_count", baseTables.Length);
        using var reader = command.ExecuteReader();
        reader.Read();
        if (!reader.GetBoolean(0) || !reader.GetBoolean(1) || !reader.GetBoolean(2) ||
            reader.GetBoolean(3) != (applied >= 3) ||
            (applied >= 3 && !reader.GetBoolean(4)) ||
            reader.GetBoolean(5) != (applied >= 4))
            throw InvalidSchema();
    }

    private static InvalidOperationException InvalidSchema() =>
        new("Public schema does not match the migration journal; no changes applied.");
}
