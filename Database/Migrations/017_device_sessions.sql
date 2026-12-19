CREATE TABLE public.device_sessions (
    token_hash bytea PRIMARY KEY CHECK (octet_length(token_hash) = 32),
    session_id uuid NOT NULL UNIQUE,
    user_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    credential text NOT NULL,
    expires_at timestamptz NOT NULL
);

CREATE INDEX ix_device_sessions_user_id ON public.device_sessions (user_id);
CREATE INDEX ix_device_sessions_expires_at ON public.device_sessions (expires_at);
