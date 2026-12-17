-- Yalnızca kayıt sayıları döner. Daha önce yuvarlanmış tutarların ilk değeri belirlenemez.
SELECT count(*) AS total_rows,
       count(*) FILTER (WHERE amount = 0) AS zero_rows,
       count(*) FILTER (WHERE amount < 0) AS negative_rows,
       count(*) FILTER (WHERE amount > 99999999.99 OR amount IS NULL) AS other_invalid_rows
FROM public.incomes;
