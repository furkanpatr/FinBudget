CREATE TABLE public.payment_expenses (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    future_payment_id INTEGER NOT NULL UNIQUE REFERENCES public.future_payments(id),
    expense_id INTEGER NOT NULL UNIQUE REFERENCES public.expenses(id)
);

-- Yalnızca daha önce açıkça eşleştirilmiş ödemeleri taşı.
INSERT INTO public.payment_expenses(future_payment_id, expense_id)
SELECT future_payment_id, expense_id
FROM public.expense_imports
WHERE future_payment_id IS NOT NULL AND expense_id IS NOT NULL;
