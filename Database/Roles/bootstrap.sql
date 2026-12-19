-- Yalnızca FinBudget’a ayrılmış sunucuda bir kez çalıştırın. DbUp ile çalıştırmayın.
\set ON_ERROR_STOP on
\if :{?managed_fresh}
\else
  \set managed_fresh false
\endif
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
SELECT set_config('finbudget.managed_fresh', :'managed_fresh', true);

DO $guard$
DECLARE
    existing boolean := current_setting('finbudget.upgrade_existing')::boolean;
    managed boolean := current_setting('finbudget.managed_fresh')::boolean;
    item record;
BEGIN
    IF current_database() NOT IN ('finbudget', 'finbudget_automated_test')
       OR NOT (SELECT rolsuper OR (managed AND rolcreaterole) FROM pg_roles WHERE rolname = current_user)
       OR current_user <> pg_get_userbyid((SELECT datdba FROM pg_database WHERE datname = current_database()))
    THEN
        RAISE EXCEPTION 'Requires a dedicated FinBudget database and its bootstrap owner';
    END IF;
    IF managed AND (
        existing OR current_database() <> 'finbudget' OR current_setting('server_version_num')::int < 170000
        OR NOT EXISTS (SELECT FROM pg_stat_ssl WHERE pid = pg_backend_pid() AND ssl)
        OR EXISTS (SELECT FROM pg_proc WHERE pronamespace = 'public'::regnamespace)
        OR EXISTS (SELECT FROM pg_type WHERE typnamespace = 'public'::regnamespace)
        OR EXISTS (SELECT FROM pg_namespace WHERE nspname <> 'public'
                   AND nspname <> 'information_schema' AND nspname !~ '^pg_')
    ) THEN
        RAISE EXCEPTION 'Managed setup requires TLS and an empty dedicated finbudget database on PostgreSQL 17+';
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
                 'budget_limits','recurring_payments','future_payments','future_payment_history','expense_imports', 'payment_expenses','accounts','cards','savings_goals','create_requests','protection_keys','push_state','device_sessions','feature_usage','schemaversions'))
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
\if :managed_fresh
-- PostgreSQL 17 requires SET membership and database CREATE for ownership transfer.
GRANT finbudget_migrator TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
GRANT CREATE ON DATABASE :"target" TO finbudget_migrator;
\endif
ALTER SCHEMA public OWNER TO finbudget_migrator;
\if :managed_fresh
REVOKE CREATE ON DATABASE :"target" FROM finbudget_migrator;
SET LOCAL ROLE finbudget_migrator;
\endif
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO finbudget_runtime;

-- Sahiplik yalnızca denetlenen tablolara ve bunlara bağlı dizilere aktarılır.
SELECT format('ALTER TABLE public.%I OWNER TO finbudget_migrator', relname)
FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
\gexec

SELECT 'ALTER FUNCTION public.delete_finbudget_account(integer,text) OWNER TO finbudget_migrator'
WHERE to_regprocedure('public.delete_finbudget_account(integer,text)') IS NOT NULL
\gexec
SELECT 'ALTER FUNCTION public.add_feature_usage(date,text,bigint) OWNER TO finbudget_migrator'
WHERE to_regprocedure('public.add_feature_usage(date,text,bigint)') IS NOT NULL
\gexec

-- Yeni nesneler için grants.sql içinde ayrıca yetki verilmeli.
ALTER DEFAULT PRIVILEGES FOR ROLE finbudget_migrator REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
\if :managed_fresh
RESET ROLE;
REVOKE finbudget_migrator FROM CURRENT_USER;
\endif
COMMIT;
