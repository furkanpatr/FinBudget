\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path = pg_catalog;
DO $guard$
BEGIN
    IF current_database() NOT IN ('finbudget', 'finbudget_automated_test')
       OR current_user <> 'finbudget_migrator'
       OR (SELECT nspowner FROM pg_namespace WHERE nspname = 'public') <> current_user::regrole
    THEN
        RAISE EXCEPTION 'Expected the FinBudget schema owner';
    END IF;
END
$guard$;

-- No blanket grants to future tables, the journal or identity sequences.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, finbudget_runtime;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, finbudget_runtime;
GRANT SELECT ON public.categories, public.income_categories, public.payment_methods
    TO finbudget_runtime;
GRANT SELECT, INSERT ON public.users, public.future_payment_history
    TO finbudget_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.expenses, public.incomes,
    public.budget_limits, public.recurring_payments, public.future_payments
    TO finbudget_runtime;
COMMIT;
