\set ON_ERROR_STOP on

BEGIN READ ONLY;
SET LOCAL search_path = pg_catalog;

DO $verify$
DECLARE
    runtime_role oid;
    migrator_role oid;
    target_database oid;
    public_schema oid;
    target_role record;
    relation record;
    relation_owner oid;
    table_name text;
    privilege text;
    permitted boolean;
    application_tables constant text[] := ARRAY[
        'budget_limits', 'categories', 'expenses', 'expense_imports', 'payment_expenses', 'future_payment_history', 'future_payments',
        'income_categories', 'incomes', 'payment_methods', 'recurring_payments', 'users', 'accounts', 'cards', 'savings_goals',
        'create_requests', 'protection_keys', 'push_state', 'device_sessions', 'feature_usage'
    ];
BEGIN
    IF current_database() NOT IN ('finbudget', 'finbudget_automated_test') THEN
        RAISE EXCEPTION 'Unexpected database: %', current_database();
    END IF;
    IF session_user <> 'finbudget_runtime' OR current_user <> 'finbudget_runtime' THEN
        RAISE EXCEPTION 'Connect as finbudget_runtime to verify role privileges';
    END IF;

    SELECT oid INTO STRICT runtime_role FROM pg_roles WHERE rolname = 'finbudget_runtime';
    SELECT oid INTO STRICT migrator_role FROM pg_roles WHERE rolname = 'finbudget_migrator';
    SELECT oid INTO STRICT target_database FROM pg_database WHERE datname = current_database();
    SELECT oid INTO public_schema
    FROM pg_namespace WHERE nspname = 'public' AND nspowner = migrator_role;
    IF public_schema IS NULL THEN
        RAISE EXCEPTION 'The public schema must be owned by finbudget_migrator';
    END IF;

    FOR target_role IN
        SELECT oid, rolname, rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls
        FROM pg_roles WHERE oid IN (runtime_role, migrator_role)
    LOOP
        IF NOT target_role.rolcanlogin OR target_role.rolsuper OR target_role.rolcreatedb
            OR target_role.rolcreaterole OR target_role.rolreplication OR target_role.rolbypassrls
        THEN
            RAISE EXCEPTION 'Unexpected role attributes for %', target_role.rolname;
        END IF;
        IF EXISTS (SELECT FROM pg_auth_members WHERE member = target_role.oid) THEN
            RAISE EXCEPTION '% must have no role memberships', target_role.rolname;
        END IF;
        IF EXISTS (SELECT FROM pg_database WHERE datdba = target_role.oid) THEN
            RAISE EXCEPTION '% must have no database ownership', target_role.rolname;
        END IF;

        IF NOT has_database_privilege(target_role.oid, target_database, 'CONNECT')
            OR has_database_privilege(target_role.oid, target_database, 'CONNECT WITH GRANT OPTION')
            OR has_database_privilege(target_role.oid, target_database, 'CREATE, TEMPORARY')
        THEN
            RAISE EXCEPTION '% must have only CONNECT on %', target_role.rolname, current_database();
        END IF;
        IF NOT has_schema_privilege(target_role.oid, public_schema, 'USAGE')
            OR has_schema_privilege(target_role.oid, public_schema, 'CREATE')
                IS DISTINCT FROM (target_role.oid = migrator_role)
            OR has_schema_privilege(target_role.oid, public_schema, 'USAGE WITH GRANT OPTION')
                IS DISTINCT FROM (target_role.oid = migrator_role)
            OR has_schema_privilege(target_role.oid, public_schema, 'CREATE WITH GRANT OPTION')
                IS DISTINCT FROM (target_role.oid = migrator_role)
        THEN
            RAISE EXCEPTION 'Unexpected public schema privileges for %', target_role.rolname;
        END IF;
        IF EXISTS (
            SELECT FROM pg_namespace
            WHERE oid <> public_schema AND has_schema_privilege(target_role.oid, oid, 'CREATE')
        ) OR EXISTS (
            SELECT FROM pg_tablespace WHERE has_tablespace_privilege(target_role.oid, oid, 'CREATE')
        ) THEN
            RAISE EXCEPTION 'Unexpected schema or tablespace CREATE privilege for %', target_role.rolname;
        END IF;
    END LOOP;

    IF EXISTS (
        SELECT FROM pg_shdepend
        WHERE refclassid = 'pg_authid'::regclass AND refobjid = runtime_role AND deptype = 'o'
    ) THEN
        RAISE EXCEPTION 'finbudget_runtime must have no object ownership';
    END IF;

    FOREACH table_name IN ARRAY application_tables || 'schemaversions'::text
    LOOP
        SELECT relowner INTO relation_owner
        FROM pg_class
        WHERE relnamespace = public_schema AND relname = table_name AND relkind IN ('r', 'p');

        IF relation_owner IS DISTINCT FROM migrator_role THEN
            RAISE EXCEPTION 'public.% is missing or not owned by finbudget_migrator', table_name;
        END IF;
        IF table_name IN ('create_requests', 'protection_keys', 'push_state', 'device_sessions', 'feature_usage') THEN
            CONTINUE;
        END IF;
        IF pg_get_serial_sequence(
            format('public.%I', table_name),
            CASE WHEN table_name = 'schemaversions' THEN 'schemaversionsid' ELSE 'id' END
        ) IS NULL THEN
            RAISE EXCEPTION 'public.% has no owned ID sequence', table_name;
        END IF;
    END LOOP;

    FOR relation IN
        SELECT oid, relname, relkind, relowner FROM pg_class
        WHERE relnamespace = public_schema AND relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
    LOOP
        IF relation.relkind = 'S' THEN
            IF relation.relowner <> migrator_role
                OR NOT has_sequence_privilege(migrator_role, relation.oid, 'USAGE WITH GRANT OPTION')
                OR NOT has_sequence_privilege(migrator_role, relation.oid, 'SELECT WITH GRANT OPTION')
                OR NOT has_sequence_privilege(migrator_role, relation.oid, 'UPDATE WITH GRANT OPTION')
                OR has_sequence_privilege(runtime_role, relation.oid, 'USAGE, SELECT, UPDATE')
            THEN
                RAISE EXCEPTION 'Unexpected sequence owner or privileges on public.%', relation.relname;
            END IF;
            CONTINUE;
        END IF;

        FOREACH privilege IN ARRAY ARRAY[
            'SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN'
        ]
        LOOP
            permitted := CASE
                WHEN relation.relname = 'feature_usage' THEN false
                WHEN relation.relname IN ('categories', 'payment_methods', 'income_categories')
                    THEN privilege = 'SELECT'
                WHEN relation.relname IN ('users', 'future_payment_history', 'expense_imports', 'payment_expenses', 'create_requests', 'protection_keys')
                    THEN privilege IN ('SELECT', 'INSERT')
                WHEN relation.relname IN ('accounts','cards','push_state')
                    THEN privilege IN ('SELECT', 'INSERT', 'UPDATE')
                WHEN relation.relname = 'device_sessions'
                    THEN privilege IN ('SELECT', 'INSERT', 'DELETE')
                WHEN relation.relname = ANY(application_tables)
                    THEN privilege IN ('SELECT', 'INSERT', 'UPDATE', 'DELETE')
                ELSE false
            END;
            IF has_table_privilege(runtime_role, relation.oid, privilege) IS DISTINCT FROM permitted
                OR has_table_privilege(runtime_role, relation.oid, privilege || ' WITH GRANT OPTION')
            THEN
                RAISE EXCEPTION 'Unexpected finbudget_runtime % privilege on public.%',
                    privilege, relation.relname;
            END IF;
            IF relation.relname='users' AND privilege='UPDATE' THEN
                IF EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid=relation.oid AND a.attnum>0 AND NOT a.attisdropped
                    AND (has_column_privilege(runtime_role, relation.oid, a.attnum, 'UPDATE')
                        IS DISTINCT FROM (a.attname IN ('password_hash','recovery_hash'))
                        OR has_column_privilege(runtime_role, relation.oid, a.attnum, 'UPDATE WITH GRANT OPTION'))) THEN
                    RAISE EXCEPTION 'Unexpected credential permissions';
                END IF;
            ELSIF privilege IN ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES') THEN
                IF has_any_column_privilege(runtime_role, relation.oid, privilege) IS DISTINCT FROM permitted
                    OR has_any_column_privilege(runtime_role, relation.oid, privilege || ' WITH GRANT OPTION')
                THEN
                    RAISE EXCEPTION 'Unexpected finbudget_runtime column % privilege on public.%',
                        privilege, relation.relname;
                END IF;
            END IF;
            IF (relation.relname = ANY(application_tables) OR relation.relname = 'schemaversions')
                AND NOT has_table_privilege(migrator_role, relation.oid, privilege || ' WITH GRANT OPTION')
            THEN
                RAISE EXCEPTION 'finbudget_migrator lacks % with grant option on public.%',
                    privilege, relation.relname;
            END IF;
        END LOOP;
    END LOOP;
    IF NOT has_function_privilege(runtime_role,'public.delete_finbudget_account(integer,text)','EXECUTE')
       OR has_function_privilege(runtime_role,'public.delete_finbudget_account(integer,text)','EXECUTE WITH GRANT OPTION') THEN
        RAISE EXCEPTION 'Unexpected account removal privileges';
    END IF;
    IF NOT EXISTS (
        SELECT FROM pg_proc p
        WHERE p.oid = 'public.add_feature_usage(date,text,bigint)'::regprocedure
          AND p.proowner = migrator_role AND p.prosecdef
          AND p.proconfig @> ARRAY['search_path=pg_catalog, pg_temp']
          AND has_function_privilege(runtime_role,p.oid,'EXECUTE')
          AND NOT has_function_privilege(runtime_role,p.oid,'EXECUTE WITH GRANT OPTION')
          AND NOT EXISTS (SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner)))
                          WHERE grantee NOT IN (runtime_role, migrator_role))
    ) THEN
        RAISE EXCEPTION 'Unexpected usage function owner, path or privileges';
    END IF;
END;
$verify$;

COMMIT;
