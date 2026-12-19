CREATE TABLE public.feature_usage (
    day date NOT NULL,
    feature text COLLATE "C" NOT NULL CHECK (feature IN (
        'income_add','income_edit','income_remove','expense_add','expense_edit','expense_remove',
        'plan_add','plan_edit','plan_remove','plan_pay','plan_postpone','plan_undo',
        'recurring_add','recurring_edit','recurring_remove','recurring_toggle',
        'budget_add','budget_edit','budget_remove','savings_save','savings_remove',
        'import_preview','import_confirm','account_add','card_add','export_data',
        'view_overview','view_budgets','view_discipline','view_settings'
    )),
    uses bigint NOT NULL CHECK (uses > 0),
    PRIMARY KEY (day, feature)
);
REVOKE ALL ON public.feature_usage FROM PUBLIC;

CREATE FUNCTION public.add_feature_usage(p_day date, p_feature text, p_uses bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    today date := (statement_timestamp() AT TIME ZONE 'Europe/Istanbul')::date;
BEGIN
    IF p_day IS NULL OR p_day NOT BETWEEN today - 6 AND today THEN
        RAISE EXCEPTION 'Invalid usage date' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.feature_usage AS totals (day, feature, uses)
    VALUES (p_day, p_feature, p_uses)
    ON CONFLICT (day, feature) DO UPDATE SET uses = totals.uses + EXCLUDED.uses;
    DELETE FROM public.feature_usage WHERE day < today - 89;
END;
$$;
REVOKE ALL ON FUNCTION public.add_feature_usage(date,text,bigint) FROM PUBLIC;
