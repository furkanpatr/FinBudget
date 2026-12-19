-- Keep writes from waiting behind a long running transaction during rollout.
SET LOCAL lock_timeout = '5s';
CREATE INDEX ix_expenses_user_date ON public.expenses (user_id, date, id);
CREATE INDEX ix_incomes_user_date ON public.incomes (user_id, date, id);
CREATE INDEX ix_future_payments_user_date ON public.future_payments (user_id, planned_date, id);
CREATE INDEX ix_history_user_created ON public.future_payment_history (user_id, created_at DESC, id DESC);
CREATE INDEX ix_recurring_user_due ON public.recurring_payments (user_id, next_due_date, id);
