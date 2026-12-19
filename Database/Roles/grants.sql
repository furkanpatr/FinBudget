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

-- API hesabına yeni tablolar, diziler ve geçiş günlüğü için toplu yetki vermeyin.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, finbudget_runtime;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, finbudget_runtime;
GRANT EXECUTE ON FUNCTION public.delete_finbudget_account(integer,text) TO finbudget_runtime;
REVOKE ALL ON FUNCTION public.add_feature_usage(date,text,bigint) FROM PUBLIC, finbudget_runtime;
GRANT EXECUTE ON FUNCTION public.add_feature_usage(date,text,bigint) TO finbudget_runtime;
GRANT UPDATE (password_hash,recovery_hash) ON public.users TO finbudget_runtime;
GRANT SELECT ON public.categories, public.income_categories, public.payment_methods
    TO finbudget_runtime;
GRANT SELECT, INSERT ON public.users, public.future_payment_history, public.expense_imports, public.payment_expenses
    TO finbudget_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.expenses, public.incomes,
    public.budget_limits, public.savings_goals, public.recurring_payments, public.future_payments
    TO finbudget_runtime;
GRANT SELECT, INSERT, UPDATE ON public.accounts, public.cards TO finbudget_runtime;
GRANT SELECT, INSERT ON public.create_requests, public.protection_keys TO finbudget_runtime;
GRANT SELECT, INSERT, UPDATE ON public.push_state TO finbudget_runtime;
GRANT SELECT, INSERT, DELETE ON public.device_sessions TO finbudget_runtime;
COMMIT;
