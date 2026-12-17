CREATE TABLE public.accounts (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id integer NOT NULL REFERENCES public.users(id),
    name varchar(80) NOT NULL CHECK (btrim(name) <> ''),
    archived boolean NOT NULL DEFAULT false,
    UNIQUE (user_id,id)
);

CREATE TABLE public.cards (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id integer NOT NULL REFERENCES public.users(id),
    name varchar(80) NOT NULL CHECK (btrim(name) <> ''),
    archived boolean NOT NULL DEFAULT false,
    UNIQUE (user_id,id)
);

CREATE UNIQUE INDEX ux_accounts_name ON public.accounts(user_id, lower(name));
CREATE UNIQUE INDEX ux_cards_name ON public.cards(user_id, lower(name));

ALTER TABLE public.incomes ADD COLUMN account_id integer,
    ADD FOREIGN KEY(user_id,account_id) REFERENCES public.accounts(user_id,id);

ALTER TABLE public.expenses ADD COLUMN account_id integer,
    ADD COLUMN card_id integer,
    ADD COLUMN installment_count smallint NOT NULL DEFAULT 1,
    ADD FOREIGN KEY(user_id,account_id) REFERENCES public.accounts(user_id,id),
    ADD FOREIGN KEY(user_id,card_id) REFERENCES public.cards(user_id,id),
    ADD CHECK (num_nonnulls(account_id,card_id) <= 1),
    ADD CHECK (installment_count BETWEEN 1 AND 120 AND amount*100>=installment_count);

CREATE INDEX ix_expenses_installments ON public.expenses(user_id,date) WHERE installment_count>1;
