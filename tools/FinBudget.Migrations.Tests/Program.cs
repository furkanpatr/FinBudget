using DbUp;
using DbUp.Engine;
using FinBudget.Migrations;
using FinBudget.Api.Helpers;
using System.Security.Cryptography;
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

// Her senaryo ayrı veritabanı kullanır. Boşta kalan bağlantıların sunucuda birikmesini önlüyoruz.
baseline.Pooling = false;
var allScripts = MigrationRunner.LoadScripts();
var scripts = allScripts.Take(3).ToArray();
Assert(scripts.Select(s => s.Name).SequenceEqual(new[]
{
    currentPrefix + initial, currentPrefix + seed, currentPrefix + schedule
}), "Stable current resource names");

var expectedCurrent = allScripts.Select(s => s.Name).ToArray();
var expectedLegacy = new[] { legacyPrefix + initial, legacyPrefix + seed, legacyPrefix + schedule };

// Boş kurulum ve değişiklik yapmadan ikinci çalıştırma.
var empty = NewDatabase();
ExpectApplied(MigrationRunner.Run(empty), allScripts.Count);
AssertJournal(empty, expectedCurrent);
Assert(allScripts.Count >= 16 && allScripts[15].Name == currentPrefix + "016_user_date_indexes.sql",
    "Expected the user date index migration in position 016");
Assert(allScripts.Count >= 17 && allScripts[16].Name == currentPrefix + "017_device_sessions.sql",
    "Expected the device sessions migration in position 017");
Assert((bool)Scalar(empty, """
    SELECT count(*) = 2 FROM pg_index
    WHERE indrelid = 'public.device_sessions'::regclass AND indisvalid
      AND indexrelid IN ('public.ix_device_sessions_user_id'::regclass,
                         'public.ix_device_sessions_expires_at'::regclass)
    """)!, "Device session lookup and expiry indexes");
Assert(allScripts.Count >= 19 && allScripts[18].Name == currentPrefix + "019_profile_protection.sql",
    "Expected the profile migration in position 019");
Assert(allScripts.Count >= 20 && allScripts[19].Name == currentPrefix + "020_remove_counters.sql",
    "Expected retirement migration in position 020");
Assert((bool)Scalar(empty, """
    SELECT to_regclass('public.feature_usage') IS NULL
       AND to_regprocedure('public.add_feature_usage(date,text,bigint)') IS NULL
    """)!, "Retired objects must be absent");
var previous = NewDatabase();
ExpectApplied(MigrationRunner.Run(previous,allScripts.Take(18).ToArray()),18);
InsertSyntheticData(previous, scheduleExists:true);
Execute(previous,"INSERT INTO public.feature_usage VALUES(current_date,'income_add',3)");
var saved = DataSnapshot(previous);
ExpectApplied(MigrationRunner.Run(previous),allScripts.Count-18);
Assert(DataSnapshot(previous)==saved,"Removal changed financial data");
Assert((bool)Scalar(previous,"SELECT to_regclass('public.feature_usage') IS NULL")!, "Legacy table still exists");
ExpectApplied(MigrationRunner.Run(previous),0);
Console.WriteLine("PASS upgrade from 018 without financial changes");
Assert((bool)Scalar(empty, """
    SELECT to_regclass('public.create_requests') IS NOT NULL
       AND to_regclass('public.protection_keys') IS NOT NULL
       AND to_regclass('public.push_state') IS NOT NULL
       AND (SELECT count(*) FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
            WHERE c.relnamespace='public'::regnamespace AND i.indisvalid
              AND c.relname IN ('ix_expenses_user_date','ix_incomes_user_date','ix_future_payments_user_date',
                                'ix_history_user_created','ix_recurring_user_due'))=5
    """)!, "Managed persistence tables and user indexes");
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
Assert((bool)Scalar(empty, """
    SELECT to_regclass('public.accounts') IS NOT NULL AND to_regclass('public.cards') IS NOT NULL
    """)!, "Payment sources");
var emptyJournal = JournalSnapshot(empty);
ExpectApplied(MigrationRunner.Run(empty), 0);
Assert(JournalSnapshot(empty) == emptyJournal, "Empty upgrade rerun changed journal");
Console.WriteLine("PASS empty -> current, repeat");

var beforeLinks = NewDatabase();
ExpectApplied(MigrationRunner.Run(beforeLinks, allScripts.Take(6).ToArray()), 6);
InsertSyntheticData(beforeLinks, scheduleExists: true);
Execute(beforeLinks, """
    UPDATE public.future_payments SET status='paid', amount=17.25, planned_date='2026-02-02' WHERE id=1;
    INSERT INTO public.expense_imports(user_id,document_hash,row_number,expense_id,future_payment_id)
    VALUES(1,decode(repeat('ab',32),'hex'),1,1,1),
          (1,decode(repeat('ab',32),'hex'),2,2,NULL);
    """);
var beforeLinkData = DataSnapshot(beforeLinks);
ExpectApplied(MigrationRunner.Run(beforeLinks), allScripts.Count - 6);
Assert((bool)Scalar(beforeLinks, """
    SELECT count(*)=1 AND bool_and(future_payment_id=1 AND expense_id=1)
    FROM public.payment_expenses
    """)!, "Only explicit payment links should migrate");
Assert(DataSnapshot(beforeLinks) == beforeLinkData, "Payment links changed historical data");
ExpectApplied(MigrationRunner.Run(beforeLinks), 0);
Assert((bool)Scalar(beforeLinks, """
    SELECT NOT EXISTS (SELECT FROM expenses WHERE account_id IS NOT NULL OR card_id IS NOT NULL OR installment_count<>1)
      AND NOT EXISTS (SELECT FROM incomes WHERE account_id IS NOT NULL)
    """)!, "Old rows must not be assigned to a payment source");
Console.WriteLine("PASS payment links from 006");
var cipher = new ProfileCipher(Convert.ToHexString(RandomNumberGenerator.GetBytes(32)));
try
{
    ProfileUpgrade.Run(beforeLinks,cipher,false);
    throw new Exception("Missing conversion consent was accepted");
}
catch (InvalidOperationException ex) when (ex.Message.Contains("FINBUDGET_CONVERT_PROFILES")) { }
Assert(DataSnapshot(beforeLinks)==beforeLinkData,"Refused profile conversion modified records");
Assert(ProfileUpgrade.Run(beforeLinks,cipher,true)==1,"Expected one encrypted account");
var converted=DataSnapshot(beforeLinks);
Assert(!converted.Contains("fixture@example.invalid"),"Plaintext profile remained");
Assert(ProfileUpgrade.Run(beforeLinks,cipher,false)==0,"Repeated profile conversion");
try
{
    ProfileUpgrade.Run(beforeLinks,new ProfileCipher(Convert.ToHexString(RandomNumberGenerator.GetBytes(32))),true);
    throw new Exception("Wrong profile key accepted");
}
catch (CryptographicException) { }
Assert(DataSnapshot(beforeLinks)==converted,"Wrong key changed records");
Console.WriteLine("PASS profile migration, consent, repeat and wrong key");

// Yeni adlarla 002 sürümüne kadar uygulanmış, veri içeren kurulum.
UpgradeFixture(currentPrefix, "current002", currentPrefix + schedule);

// Eski 002 kaydından sonra yalnızca 003 yeni adıyla eklenmeli.
UpgradeFixture(legacyPrefix, "legacy002", currentPrefix + schedule);

// Eski üç kayıt aynen korunmalı.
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

// Betik hata verirse hem şema hem veri değişiklikleri geri alınmalı ve başarı kaydı oluşmamalı.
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

// Eksik, karışık veya yinelenen geçmiş ile kayıtsız şema değişikliklerini reddet.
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
// Aynı adlı benzersiz indeks yanlış sütunları kullanıyor olabilir.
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

// Kilit bırakılana kadar ikinci geçiş başlamamalı.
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
    // Bağlantıda belirtilen veritabanına dokunmuyoruz. Test veritabanları ayrıca oluşturulur ve silinmez.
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
        'users', (SELECT jsonb_agg((jsonb_build_object('recovery_hash',NULL,'email_lookup',NULL,'profile_data',NULL) || to_jsonb(t)) ORDER BY id) FROM public.users t),
        'expenses', (SELECT jsonb_agg(to_jsonb(t) - 'account_id' - 'card_id' - 'installment_count' ORDER BY id) FROM public.expenses t),
        'incomes', (SELECT jsonb_agg(to_jsonb(t) - 'account_id' ORDER BY id) FROM public.incomes t),
        'budget_limits', (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.budget_limits t),
        'recurring_payments', (SELECT jsonb_agg((jsonb_build_object('automatic',false) || to_jsonb(t)) - 'schedule_day' ORDER BY id) FROM public.recurring_payments t),
        'future_payments', (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.future_payments t),
        'future_payment_history', (SELECT jsonb_agg((jsonb_build_object('reverses_id',NULL) || to_jsonb(t)) ORDER BY id) FROM public.future_payment_history t)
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
