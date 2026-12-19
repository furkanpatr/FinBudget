ALTER TABLE public.recurring_payments
    ADD COLUMN automatic boolean NOT NULL DEFAULT false,
    ADD CONSTRAINT automatic_monthly_only CHECK (NOT automatic OR frequency = 'monthly');

CREATE INDEX ix_recurring_automatic_due ON public.recurring_payments(next_due_date, id)
    WHERE automatic AND is_active;
