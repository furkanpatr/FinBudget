-- Dedicated to this instance. ASP.NET encrypts key material with the deployment certificate.
CREATE TABLE public.protection_keys (
    name text PRIMARY KEY,
    xml text NOT NULL
);

-- One encrypted Web Push registry including the stable VAPID key.
CREATE TABLE public.push_state (
    id integer PRIMARY KEY CHECK (id = 1),
    payload bytea NOT NULL,
    version bigint NOT NULL DEFAULT 1
);
