using DbUp;
using DbUp.Engine;
using FinBudget.Migrations;
using Npgsql;

const string legacyPrefix = "PersonalFinanceTracker.Migrations.";
const string currentPrefix = "FinBudget.Migrations.";
const string initial = "001_initial_schema.sql";
const string seed = "002_seed_reference_data.sql";
const string schedule = "003_recurring_payment_schedule_day.sql";

if (Environment.GetEnvironmentVariable("FINBUDGET_MIGRATION_FIXTURES") != "YES")
    throw new InvalidOperationException("Explicit opt-in for disposable migration fixture databases is required.");

NpgsqlConnectionStringBuilder baseline;
try
{
    baseline = new NpgsqlConnectionStringBuilder(
        Environment.GetEnvironmentVariable("FINBUDGET_TEST_CONNECTION"));
}
catch (Exception exception) when (exception is ArgumentException or FormatException or OverflowException)
{
    throw new InvalidOperationException("Invalid fixture connection settings.");
}
if (baseline.Host is not ("127.0.0.1" or "localhost") ||
    baseline.Database != "finbudget_automated_test")
    throw new InvalidOperationException("Fixture target must be the dedicated local test server.");

// Every fixture uses a distinct database. Idle per-database pools would
// otherwise retain server connections until the entire harness exits.
baseline.Pooling = false;
var allScripts = MigrationRunner.LoadScripts();
var scripts = allScripts.Take(3).ToArray();
Assert(scripts.Select(s => s.Name).SequenceEqual(new[]
{
    currentPrefix + initial, currentPrefix + seed, currentPrefix + schedule
}), "Stable current resource names");

var expectedCurrent = allScripts.Select(s => s.Name).ToArray();
var expectedLegacy = new[] { legacyPrefix + initial, legacyPrefix + seed, legacyPrefix + schedule };

// 1. Empty database, then a no-op rerun.
var empty = NewDatabase();
ExpectApplied(MigrationRunner.Run(empty), allScripts.Count);
AssertJournal(empty, expectedCurrent);
AssertSeeds(empty);
Assert((bool)Scalar(empty, """
    SELECT EXISTS (
        SELECT 1 FROM pg_index
        WHERE indexrelid = to_regclass('public.ix_future_payment_history_payment_id')
          AND indrelid = 'public.future_payment_history'::regclass
          AND indisvalid AND indpred IS NULL
          AND pg_get_indexdef(indexrelid, 1, true) = 'future_payment_id'
    )
    """)!, "Payment history lookup index");
var emptyJournal = JournalSnapshot(empty);
ExpectApplied(MigrationRunner.Run(empty), 0);
Assert(JournalSnapshot(empty) == emptyJournal, "Empty upgrade rerun changed journal");
Console.WriteLine("PASS empty -> current, repeat");

// 2. Exact post-rename 002 state with non-zero user data.
UpgradeFixture(currentPrefix, "current002", currentPrefix + schedule);

// 3. Legacy 002 state; only 003 under its current name may be added.
UpgradeFixture(legacyPrefix, "legacy002", currentPrefix + schedule);

// 4. Fully upgraded pre-rename state; all three legacy rows remain byte-for-byte.
var legacy = NewDatabase();
ExpectApplied(OldStyleEngine(legacy, legacyPrefix, 3).PerformUpgrade(), 3);
InsertSyntheticData(legacy, scheduleExists: true);
var legacyJournal = JournalSnapshot(legacy);
var legacyData = DataSnapshot(legacy);
ExpectApplied(MigrationRunner.Run(legacy, scripts), 0);
ExpectApplied(MigrationRunner.Run(legacy, scripts), 0);
AssertJournal(legacy, expectedLegacy);
Assert(JournalSnapshot(legacy) == legacyJournal, "Legacy journal rows modified");
Assert(DataSnapshot(legacy) == legacyData, "Legacy data modified");
Assert(Convert.ToInt16(Scalar(legacy, "SELECT schedule_day FROM public.recurring_payments")) == 28,
    "Legacy schedule_day modified");
AssertSeeds(legacy);
Console.WriteLine("PASS legacy003 -> current, repeat");

ExpectApplied(MigrationRunner.Run(legacy), allScripts.Count - 3);
AssertJournal(legacy, expectedLegacy.Concat(expectedCurrent.Skip(3)).ToArray());
ExpectApplied(MigrationRunner.Run(legacy), 0);
Assert(DataSnapshot(legacy) == legacyData, "Income upgrade modified historical rows");
foreach (var amount in new[] { "0", "-1", "0.004", "'NaN'" })
{
    try
    {
        Execute(legacy, $"""
            INSERT INTO public.incomes (user_id, income_category_id, amount, date)
            VALUES (1, 1, {amount}, '2026-02-01')
            """);
        throw new Exception("Invalid income accepted");
    }
    catch (PostgresException e) when (e.SqlState == PostgresErrorCodes.CheckViolation &&
                                       e.ConstraintName == "ck_incomes_amount") { }
}
Assert(DataSnapshot(legacy) == legacyData, "Rejected income changed rows");

var invalidIncome = NewDatabase();
ExpectApplied(MigrationRunner.Run(invalidIncome, scripts), 3);
InsertSyntheticData(invalidIncome, scheduleExists: true);
Execute(invalidIncome, "UPDATE public.incomes SET amount = 0");
var invalidData = DataSnapshot(invalidIncome);
var invalidJournal = JournalSnapshot(invalidIncome);
var rejected = MigrationRunner.Run(invalidIncome);
Assert(!rejected.Successful && rejected.Error.ToString().Contains("Income amount review required for 1 row"),
    "Invalid historical income must stop 004 with an aggregate count");
Assert(JournalSnapshot(invalidIncome) == invalidJournal && DataSnapshot(invalidIncome) == invalidData,
    "Failed income preflight changed the journal or historical data");
Console.WriteLine("PASS income constraint and historical data protection");

// 5. DbUp's per-script transaction rolls back DDL and DML AND leaves no
// successful journal row when a later statement in that script fails.
var rollback = NewDatabase();
ExpectApplied(MigrationRunner.Run(rollback, scripts), 3);
InsertSyntheticData(rollback, scheduleExists: true);
var beforeRollbackData = DataSnapshot(rollback);
var beforeRollbackJournal = JournalSnapshot(rollback);
var failing = scripts.Append(new SqlScript(currentPrefix + "004_fixture_failure.sql", """
    CREATE TABLE public.fixture_should_rollback (id integer);
    UPDATE public.expenses SET amount = 999.99;
    SELECT 1 / 0;
    """)).ToArray();
Assert(!MigrationRunner.Run(rollback, failing).Successful, "Fault injection must fail");
Assert((bool)Scalar(rollback, "SELECT to_regclass('public.fixture_should_rollback') IS NULL")!,
    "DDL was not rolled back");
Assert(DataSnapshot(rollback) == beforeRollbackData, "DML was not rolled back");
Assert(JournalSnapshot(rollback) == beforeRollbackJournal, "Failed script changed journal");
ExpectApplied(MigrationRunner.Run(rollback, scripts), 0);
Console.WriteLine("PASS per-script DDL, DML and journal rollback");

// 6. Fail closed for unjournaled schema, unknown/duplicate/mixed history,
// and a schema with 003 applied outside its journal.
var unjournaled = NewDatabase();
Execute(unjournaled, scripts[0].Contents);
ExpectRejected(unjournaled);
Assert((bool)Scalar(unjournaled, "SELECT to_regclass('public.schemaversions') IS NULL")!,
    "Unjournaled schema was adopted");

var unknown = NewDatabase();
ExpectApplied(OldStyleEngine(unknown, currentPrefix, 2).PerformUpgrade(), 2);
Execute(unknown, "UPDATE public.schemaversions SET scriptname = 'alien.002_seed_reference_data.sql' WHERE schemaversionsid = 2");
ExpectRejectedUnchanged(unknown);

var duplicate = NewDatabase();
ExpectApplied(OldStyleEngine(duplicate, currentPrefix, 2).PerformUpgrade(), 2);
Execute(duplicate, $"INSERT INTO public.schemaversions (scriptname, applied) VALUES ('{legacyPrefix + seed}', CURRENT_TIMESTAMP)");
ExpectRejectedUnchanged(duplicate);

var mixed = NewDatabase();
ExpectApplied(OldStyleEngine(mixed, currentPrefix, 2).PerformUpgrade(), 2);
Execute(mixed, $"UPDATE public.schemaversions SET scriptname = '{legacyPrefix + seed}' WHERE schemaversionsid = 2");
ExpectRejectedUnchanged(mixed);

var drift = NewDatabase();
ExpectApplied(OldStyleEngine(drift, legacyPrefix, 2).PerformUpgrade(), 2);
Execute(drift, scripts[2].Contents);
ExpectRejectedUnchanged(drift);
// A unique index with the expected name can still enforce the wrong key.
foreach (var (original, replacement) in new[]
{
    ("(recurring_payment_id, original_due_date)", "(recurring_payment_id, planned_date)"),
    ("WHERE recurring_payment_id IS NOT NULL", "WHERE recurring_payment_id IS NULL")
})
{
    var driftedIndex = NewDatabase();
    var altered = scripts[0].Contents.Replace(original, replacement, StringComparison.Ordinal);
    Assert(altered != scripts[0].Contents, "Fixture must change the index definition");
    ExpectApplied(DeployChanges.To.PostgresqlDatabase(driftedIndex)
        .WithScripts(new SqlScript(legacyPrefix + initial, altered))
        .WithTransactionPerScript().Build().PerformUpgrade(), 1);
    ExpectRejectedUnchanged(driftedIndex);
}
Console.WriteLine("PASS unknown, duplicate, reverse-mixed and unjournaled/drift rejection");

// 7. A second runner refuses to proceed while the DB-scoped lock is held.
var locked = NewDatabase();
using (var lockOwner = new NpgsqlConnection(locked))
{
    lockOwner.Open();
    using var command = new NpgsqlCommand("SELECT pg_advisory_lock(@key)", lockOwner);
    command.Parameters.AddWithValue("key", 0x46494E4255444745L);
    command.ExecuteNonQuery();
    ExpectRejected(locked);
    Assert((bool)Scalar(locked, "SELECT to_regclass('public.schemaversions') IS NULL")!,
        "Locked runner wrote a journal");
    using var unlock = new NpgsqlCommand("SELECT pg_advisory_unlock(@key)", lockOwner);
    unlock.Parameters.AddWithValue("key", 0x46494E4255444745L);
    Assert((bool)unlock.ExecuteScalar()!, "Test lock released");
}
ExpectApplied(MigrationRunner.Run(locked, scripts), 3);
Console.WriteLine("PASS competing runner exclusion");
Console.WriteLine("All migration regression fixtures passed. Dispose the test cluster to remove fixtures.");
return;

string NewDatabase()
{
    // Never operate on the database named in the caller's connection string.
    // New databases contain no existing user data and are never dropped here.
    var name = $"finbudget_f23_{Guid.NewGuid():N}";
    var admin = new NpgsqlConnectionStringBuilder(baseline.ConnectionString) { Database = "postgres" };
    using var connection = new NpgsqlConnection(admin.ConnectionString);
    connection.Open();
    using var command = new NpgsqlCommand($"""CREATE DATABASE "{name}" TEMPLATE template0""", connection);
    command.ExecuteNonQuery();
    Console.WriteLine($"Created isolated fixture: {name}");
    return new NpgsqlConnectionStringBuilder(baseline.ConnectionString) { Database = name }.ConnectionString;
}

UpgradeEngine OldStyleEngine(string connection, string prefix, int count) =>
    DeployChanges.To.PostgresqlDatabase(connection)
        .WithScripts(scripts.Take(count).Select(script =>
            new SqlScript(prefix + script.Name[currentPrefix.Length..], script.Contents)))
        .WithTransactionPerScript()
        .LogToConsole()
        .Build();

void UpgradeFixture(string prefix, string label, string expectedAdded)
{
    var connection = NewDatabase();
    ExpectApplied(OldStyleEngine(connection, prefix, 2).PerformUpgrade(), 2);
    InsertSyntheticData(connection, scheduleExists: false);
    var data = DataSnapshot(connection);
    var journal = JournalSnapshot(connection, firstTwo: true);
    AssertSeeds(connection);
    ExpectApplied(MigrationRunner.Run(connection, scripts), 1);
    AssertJournal(connection, new[] { prefix + initial, prefix + seed, expectedAdded });
    Assert(JournalSnapshot(connection, firstTwo: true) == journal, "Historical rows modified");
    Assert(DataSnapshot(connection) == data, "Synthetic values or totals changed");
    AssertSeeds(connection);
    Assert(Convert.ToInt16(Scalar(connection, "SELECT schedule_day FROM public.recurring_payments")) == 28,
        "Migration 003 did not backfill schedule_day");
    var upgraded = JournalSnapshot(connection);
    ExpectApplied(MigrationRunner.Run(connection, scripts), 0);
    Assert(JournalSnapshot(connection) == upgraded && DataSnapshot(connection) == data,
        "Repeat changed history or data");
    ExpectApplied(MigrationRunner.Run(connection), allScripts.Count - 3);
    ExpectApplied(MigrationRunner.Run(connection), 0);
    Assert(DataSnapshot(connection) == data, "Latest migration changed historical data");
    AssertSeeds(connection);
    Console.WriteLine($"PASS {label} -> current, repeat");
}

static void InsertSyntheticData(string connection, bool scheduleExists)
{
    Execute(connection, """
        INSERT INTO public.users (name, surname, email, password_hash)
        VALUES ('Fixture', 'User', 'fixture@example.invalid', 'synthetic');
        INSERT INTO public.expenses (user_id, category_id, amount, date, payment_method_id)
        VALUES (1, 1, 17.25, '2026-02-02', 1), (1, 2, 28.75, '2026-02-03', 2);
        INSERT INTO public.incomes (user_id, income_category_id, amount, date)
        VALUES (1, 1, 100.50, '2026-02-01');
        INSERT INTO public.budget_limits (user_id, category_id, amount, period)
        VALUES (1, 1, 80.00, '2026-02-01');
        """);
    Execute(connection, scheduleExists
        ? """
            INSERT INTO public.recurring_payments
            (user_id, category_id, payment_method_id, name, amount, frequency, next_due_date, importance_level, schedule_day)
            VALUES (1, 1, 1, 'Fixture recurring', 14.75, 'monthly', '2026-02-28', 'medium', 28);
            """
        : """
            INSERT INTO public.recurring_payments
            (user_id, category_id, payment_method_id, name, amount, frequency, next_due_date, importance_level)
            VALUES (1, 1, 1, 'Fixture recurring', 14.75, 'monthly', '2026-02-28', 'medium');
            """);
    Execute(connection, """
        INSERT INTO public.future_payments
        (user_id, category_id, amount, planned_date, importance_level, payment_method_id, recurring_payment_id, original_due_date)
        VALUES (1, 1, 14.75, '2026-02-28', 'medium', 1, 1, '2026-02-28');
        INSERT INTO public.future_payment_history
        (future_payment_id, user_id, action, old_planned_date, new_planned_date, importance_level)
        VALUES (1, 1, 'postponed', '2026-02-27', '2026-02-28', 'medium');
        """);
    Assert((decimal)Scalar(connection, "SELECT sum(amount) FROM public.expenses")! == 46.00m,
        "Synthetic expenses total");
    Assert((decimal)Scalar(connection, "SELECT sum(amount) FROM public.incomes")! == 100.50m,
        "Synthetic income total");
}

static string DataSnapshot(string connection) => (string)Scalar(connection, """
    SELECT jsonb_build_object(
        'users', (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.users t),
        'expenses', (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.expenses t),
        'incomes', (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.incomes t),
        'budget_limits', (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.budget_limits t),
        'recurring_payments', (SELECT jsonb_agg(to_jsonb(t) - 'schedule_day' ORDER BY id) FROM public.recurring_payments t),
        'future_payments', (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.future_payments t),
        'future_payment_history', (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.future_payment_history t)
    )::text
    """)!;

static void AssertSeeds(string connection)
{
    Assert((string)Scalar(connection, "SELECT string_agg(id::text || ':' || name, '|' ORDER BY id) FROM public.categories")! ==
        "1:Yemek|2:Ulaşım|3:Kira|4:Fatura|5:Kişisel|6:Yatırım", "Category seeds");
    Assert((string)Scalar(connection, "SELECT string_agg(id::text || ':' || name, '|' ORDER BY id) FROM public.income_categories")! ==
        "1:Maaş|2:Freelance|3:Yatırım|4:Ek Gelir|5:Diğer", "Income category seeds");
    Assert((string)Scalar(connection, "SELECT string_agg(id::text || ':' || name, '|' ORDER BY id) FROM public.payment_methods")! ==
        "1:Nakit|2:Banka Transferi|3:Kredi Kartı", "Payment method seeds");
    Assert((bool)Scalar(connection, """
        SELECT (SELECT last_value = 6 AND is_called FROM public.categories_id_seq)
           AND (SELECT last_value = 5 AND is_called FROM public.income_categories_id_seq)
           AND (SELECT last_value = 3 AND is_called FROM public.payment_methods_id_seq)
        """)!, "Reference identity sequences");
}

static string JournalSnapshot(string connection, bool firstTwo = false) =>
    (string)Scalar(connection, """
        SELECT jsonb_agg(to_jsonb(t) ORDER BY schemaversionsid)::text FROM
        (SELECT * FROM public.schemaversions ORDER BY schemaversionsid
        """ + (firstTwo ? " LIMIT 2" : "") + ") t")!;

static void AssertJournal(string connection, string[] expected) =>
    Assert((string)Scalar(connection,
        "SELECT string_agg(scriptname, '|' ORDER BY schemaversionsid) FROM public.schemaversions")!
        == string.Join('|', expected), "Exact migration journal names");

void ExpectRejectedUnchanged(string connection)
{
    var before = JournalSnapshot(connection);
    ExpectRejected(connection);
    Assert(JournalSnapshot(connection) == before, "Rejected migration modified journal");
}

void ExpectRejected(string connection)
{
    try
    {
        var result = MigrationRunner.Run(connection, scripts);
        throw new Exception($"Unsafe migration preflight did not reject (successful={result.Successful}).");
    }
    catch (InvalidOperationException exception) when (
        exception.Message.StartsWith("Migration journal is not ", StringComparison.Ordinal) ||
        exception.Message.StartsWith("Public schema does not ", StringComparison.Ordinal) ||
        exception.Message.StartsWith("Another migration runner ", StringComparison.Ordinal))
    {
        // The runner rejected the fixture before calling PerformUpgrade.
    }
}

static void ExpectApplied(DatabaseUpgradeResult result, int count)
{
    Assert(result.Successful, "Migration failed");
    Assert(result.Scripts.Count() == count, $"Expected {count} applied scripts; got {result.Scripts.Count()}");
}

static object? Scalar(string connectionString, string sql)
{
    using var connection = new NpgsqlConnection(connectionString);
    connection.Open();
    using var command = new NpgsqlCommand(sql, connection);
    return command.ExecuteScalar();
}

static void Execute(string connectionString, string sql)
{
    using var connection = new NpgsqlConnection(connectionString);
    connection.Open();
    using var command = new NpgsqlCommand(sql, connection);
    command.ExecuteNonQuery();
}

static void Assert(bool condition, string message)
{
    if (!condition)
        throw new Exception($"Assertion failed: {message}");
}
