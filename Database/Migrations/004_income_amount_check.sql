-- Do not repair historical values implicitly. Report counts only and let
-- DbUp roll back this script until the owner has reviewed affected rows.
DO $$
DECLARE
    invalid_count bigint;
BEGIN
    SELECT count(*) INTO invalid_count
    FROM public.incomes
    WHERE NOT (amount BETWEEN 0.01 AND 99999999.99);

    IF invalid_count > 0 THEN
        RAISE EXCEPTION 'Income amount review required for % row(s)', invalid_count;
    END IF;
END
$$;

ALTER TABLE public.incomes
    ADD CONSTRAINT ck_incomes_amount
    CHECK (amount BETWEEN 0.01 AND 99999999.99);
