CREATE TABLE public.expense_imports (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES public.users(id),
    document_hash BYTEA NOT NULL CHECK (octet_length(document_hash) = 32),
    row_number INTEGER NOT NULL CHECK (row_number > 0),
    expense_id INTEGER REFERENCES public.expenses(id) ON DELETE SET NULL,
    future_payment_id INTEGER UNIQUE REFERENCES public.future_payments(id),
    imported_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (user_id, document_hash, row_number)
);

CREATE UNIQUE INDEX ux_expense_imports_payment_expense
    ON public.expense_imports(expense_id) WHERE future_payment_id IS NOT NULL;

CREATE INDEX ix_expense_imports_expense ON public.expense_imports(expense_id);
