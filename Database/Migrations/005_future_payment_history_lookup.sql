-- Bound lock acquisition while installing the lookup used by PUT and DELETE.
SET LOCAL lock_timeout = '5s';

CREATE INDEX ix_future_payment_history_payment_id
    ON public.future_payment_history (future_payment_id);
