-- Corrections are append-only. No UPDATE or DELETE privilege on history is needed.
ALTER TABLE public.future_payment_history
    ADD COLUMN reverses_id integer REFERENCES public.future_payment_history(id),
    DROP CONSTRAINT future_payment_history_action_check,
    DROP CONSTRAINT chk_future_payment_history_action_dates,
    ADD CONSTRAINT history_action_dates CHECK (
        (action='paid' AND new_planned_date IS NULL AND reverses_id IS NULL)
        OR (action='postponed' AND new_planned_date IS NOT NULL AND new_planned_date>old_planned_date AND reverses_id IS NULL)
        OR (action='reversed' AND new_planned_date IS NOT NULL AND new_planned_date<old_planned_date AND reverses_id IS NOT NULL AND reverses_id<id)
    );

CREATE UNIQUE INDEX ux_history_reversal ON public.future_payment_history(reverses_id)
    WHERE reverses_id IS NOT NULL;
