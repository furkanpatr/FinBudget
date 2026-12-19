-- Replaying a deleted item must not create it again. Remove receipts with the owner.
CREATE TABLE public.create_requests (
    user_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    request_key uuid NOT NULL,
    fingerprint bytea NOT NULL CHECK (octet_length(fingerprint) = 32),
    resource_id integer NOT NULL,
    PRIMARY KEY (user_id, request_key)
);
