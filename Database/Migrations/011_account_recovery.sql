ALTER TABLE public.users ADD COLUMN recovery_hash bytea
    CHECK (recovery_hash IS NULL OR octet_length(recovery_hash)=32);
