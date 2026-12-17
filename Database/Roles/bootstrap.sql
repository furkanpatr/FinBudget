-- Yalnızca FinBudget’a ayrılmış sunucuda bir kez çalıştırın. DbUp ile çalıştırmayın.
\set ON_ERROR_STOP on
\set VERBOSITY terse
\set runtime_password ''
\set migrator_password ''
\set admin_password ''
\getenv runtime_password FINBUDGET_RUNTIME_PASSWORD
\getenv migrator_password FINBUDGET_MIGRATOR_PASSWORD
\getenv admin_password PGPASSWORD
\if :{?upgrade_existing}
\else
  \set upgrade_existing false
\endif

BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '5s';
SET LOCAL password_encryption = 'scram-sha-256';
SELECT set_config('finbudget.upgrade_existing', :'upgrade_existing', true);

DO $guard$
DECLARE
    existing boolean := current_setting('finbudget.upgrade_existing')::boolean;
    item record;
BEGIN
    IF current_database() NOT IN ('finbudget', 'finbudget_automated_test')
       OR NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user)
       OR current_user <> pg_get_userbyid((SELECT datdba FROM pg_database WHERE datname = current_database()))
    THEN
        RAISE EXCEPTION 'Requires a dedicated FinBudget database and its bootstrap owner';
    END IF;
    IF EXISTS (SELECT FROM pg_roles WHERE rolname IN ('finbudget_runtime', 'finbudget_migrator')) THEN
        RAISE EXCEPTION 'Roles already exist. Refusing to reuse or reset cluster logins';
    END IF;
    IF existing AND (to_regclass('public.schemaversions') IS NULL OR to_regclass('public.users') IS NULL) THEN
        RAISE EXCEPTION 'Existing installation requires a journal and business tables';
    END IF;
    FOR item IN
        SELECT relname, relkind, relowner FROM pg_class
        WHERE relnamespace = 'public'::regnamespace AND relkind NOT IN ('i','I')
    LOOP
        IF NOT existing OR item.relowner <> current_user::regrole OR
           NOT ((item.relkind = 'r' AND item.relname IN
                ('users','categories','payment_methods','income_categories','expenses','incomes',
                 'budget_limits','recurring_payments','future_payments','future_payment_history','expense_imports', 'payment_expenses','accounts','cards','schemaversions'))
                OR (item.relkind = 'S' AND EXISTS (
                    SELECT FROM pg_depend d JOIN pg_class s ON s.oid = d.objid
                    JOIN pg_class t ON t.oid = d.refobjid
                    WHERE s.relnamespace = 'public'::regnamespace AND s.relname = item.relname
                      AND d.classid = 'pg_class'::regclass AND d.refclassid = 'pg_class'::regclass
                      AND d.deptype IN ('a','i') AND t.relnamespace = 'public'::regnamespace)))
        THEN
            RAISE EXCEPTION 'Unexpected public object or owner. Review the database before conversion';
        END IF;
    END LOOP;
END
$guard$;

-- Parolaları sorgu metnine yazmamak için parametre olarak gönderiyoruz.
CREATE FUNCTION pg_temp.install_logins(runtime_secret text, migrator_secret text, admin_secret text)
RETURNS void LANGUAGE plpgsql AS $roles$
BEGIN
    IF length(admin_secret) = 0 OR length(runtime_secret) < 24 OR length(migrator_secret) < 24
       OR runtime_secret = migrator_secret OR admin_secret IN (runtime_secret, migrator_secret)
    THEN
        RAISE EXCEPTION 'Use three different passwords and at least 24 characters for each service';
    END IF;
    EXECUTE format('CREATE ROLE finbudget_runtime LOGIN NOINHERIT PASSWORD %L', runtime_secret);
    EXECUTE format('CREATE ROLE finbudget_migrator LOGIN NOINHERIT PASSWORD %L', migrator_secret);
END
$roles$;
SELECT pg_temp.install_logins($1, $2, $3)
\bind :runtime_password :migrator_password :admin_password
\g

SELECT current_database() AS target \gset
REVOKE ALL ON DATABASE :"target" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"target" TO finbudget_migrator, finbudget_runtime;
ALTER SCHEMA public OWNER TO finbudget_migrator;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO finbudget_runtime;

-- Sahiplik yalnızca denetlenen tablolara ve bunlara bağlı dizilere aktarılır.
SELECT format('ALTER TABLE public.%I OWNER TO finbudget_migrator', relname)
FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
\gexec

-- Yeni nesneler için grants.sql içinde ayrıca yetki verilmeli.
ALTER DEFAULT PRIVILEGES FOR ROLE finbudget_migrator REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
COMMIT;
