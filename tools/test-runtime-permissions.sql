\set ON_ERROR_STOP on
-- Yalnızca test içindir. Yetkiler hatalı olsa bile koşullar hiçbir satırı değiştirmez.
BEGIN;
SET LOCAL search_path = pg_catalog;
DO $test$
DECLARE
    probe text;
BEGIN
    IF current_database() <> 'finbudget_automated_test' OR current_user <> 'finbudget_runtime' THEN
        RAISE EXCEPTION 'Permission probes require the isolated runtime test account';
    END IF;
    PERFORM public.add_feature_usage((statement_timestamp() AT TIME ZONE 'Europe/Istanbul')::date,'income_add',1);
    FOREACH probe IN ARRAY ARRAY[
        'SELECT * FROM public.feature_usage LIMIT 0',
        'INSERT INTO public.feature_usage SELECT current_date, ''income_add'', 1 WHERE false',
        'UPDATE public.feature_usage SET uses = 1 WHERE false',
        'DELETE FROM public.feature_usage WHERE false',
        'SELECT 1 FROM public.schemaversions LIMIT 0',
        'UPDATE public.categories SET name = name WHERE false',
        'UPDATE public.income_categories SET name = name WHERE false',
        'UPDATE public.payment_methods SET name = name WHERE false',
        'UPDATE public.users SET email = email WHERE false',
        'UPDATE public.future_payment_history SET action = action WHERE false',
        'UPDATE public.create_requests SET resource_id = resource_id WHERE false',
        'DELETE FROM public.create_requests WHERE false',
        'UPDATE public.protection_keys SET xml = xml WHERE false',
        'DELETE FROM public.protection_keys WHERE false',
        'DELETE FROM public.push_state WHERE false',
        'CREATE TABLE public.f04_prohibited (id int)',
        'CREATE TEMP TABLE f04_prohibited_temp (id int)'
    ]
    LOOP
        BEGIN
            EXECUTE probe;
            RAISE EXCEPTION 'Runtime permission unexpectedly allowed: %', probe;
        EXCEPTION WHEN insufficient_privilege THEN
            NULL;
        END;
    END LOOP;
END
$test$;
ROLLBACK;
