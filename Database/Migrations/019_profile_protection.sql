-- Existing rows are converted by the offline migrator with the external profile key.
ALTER TABLE public.users
    ADD COLUMN profile_data bytea,
    ADD COLUMN email_lookup text,
    ADD CONSTRAINT profile_format CHECK (
        (profile_data IS NULL AND email_lookup IS NULL) OR
        (profile_data IS NOT NULL AND octet_length(profile_data)>28 AND
         email_lookup IS NOT NULL AND length(email_lookup)=64 AND
         name='' AND surname='' AND phone IS NULL AND email ~ '^p1:[0-9A-F]{64}$')
    );
CREATE INDEX users_email_lookup ON public.users(email_lookup);
