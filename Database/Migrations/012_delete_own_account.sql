-- Only this operation can remove immutable history. Keep ordinary table grants unchanged.
CREATE FUNCTION public.delete_finbudget_account(owner_id integer, expected_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    PERFORM 1 FROM public.users WHERE id=owner_id AND password_hash=expected_hash FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;

    -- Never detach rows owned by a different user if legacy data has inconsistent links.
    IF EXISTS (SELECT 1 FROM public.expense_imports i JOIN public.expenses e ON e.id=i.expense_id
               WHERE e.user_id=owner_id AND i.user_id<>owner_id)
       OR EXISTS (SELECT 1 FROM public.future_payment_history h JOIN public.future_payments p ON p.id=h.future_payment_id
                  WHERE p.user_id=owner_id AND h.user_id<>owner_id)
       OR EXISTS (SELECT 1 FROM public.future_payments p JOIN public.recurring_payments r ON r.id=p.recurring_payment_id
                  WHERE r.user_id=owner_id AND p.user_id IS DISTINCT FROM owner_id) THEN
        RAISE EXCEPTION 'Inconsistent account links';
    END IF;

    DELETE FROM public.payment_expenses pe USING public.future_payments p, public.expenses e
        WHERE pe.future_payment_id=p.id AND pe.expense_id=e.id AND p.user_id=owner_id AND e.user_id=owner_id;
    DELETE FROM public.expense_imports WHERE user_id=owner_id;
    DELETE FROM public.future_payment_history WHERE user_id=owner_id;
    DELETE FROM public.future_payments WHERE user_id=owner_id;
    DELETE FROM public.recurring_payments WHERE user_id=owner_id;
    DELETE FROM public.budget_limits WHERE user_id=owner_id;
    DELETE FROM public.expenses WHERE user_id=owner_id;
    DELETE FROM public.incomes WHERE user_id=owner_id;
    DELETE FROM public.cards WHERE user_id=owner_id;
    DELETE FROM public.accounts WHERE user_id=owner_id;
    DELETE FROM public.users WHERE id=owner_id;
    RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.delete_finbudget_account(integer,text) FROM PUBLIC;
