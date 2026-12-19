CREATE TABLE public.savings_goals (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    period date NOT NULL CHECK (EXTRACT(DAY FROM period)=1),
    amount numeric(10,2) NOT NULL CHECK (amount>0 AND amount<=99999999.99),
    UNIQUE (user_id,period)
);
