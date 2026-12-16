-- F01 preflight for an explicitly selected database. Returns aggregate counts only.
-- NUMERIC(10,2) cannot reveal which stored amounts have already been rounded.
SELECT count(*) AS total_rows,
       count(*) FILTER (WHERE amount = 0) AS zero_rows,
       count(*) FILTER (WHERE amount < 0) AS negative_rows,
       count(*) FILTER (WHERE amount > 99999999.99 OR amount IS NULL) AS other_invalid_rows
FROM public.incomes;
