# Secret storage, rotation, and recovery

Keep each secret in an approved secret manager or protected deployment environment. Do not commit secrets, place them in command arguments, or reuse a credential across purposes. Compose requires distinct bootstrap, migrator, runtime, JWT, and Data Protection certificate-password values. Restrict access to rendered Compose configuration, container inspection, and process environments.

## JWT signing key

- Store `FINBUDGET_JWT_KEY` separately from database credentials. The application requires at least 32 bytes.
- This application uses one signing key and has no overlapping-key rollover. Replacing it and restarting every API instance immediately invalidates all existing tokens; users must sign in again.
- If exposed, create a new high-entropy key, update the secret source, recreate/restart every API instance, and verify new sign-in and authenticated requests. Do not restore the exposed key to preserve sessions.

## PostgreSQL credentials

- Keep the bootstrap administrator, `finbudget_migrator`, and `finbudget_runtime` credentials distinct. The API uses only the runtime login; migrations and grant reconciliation use the migrator; bootstrap is for controlled administration.
- Changing Compose or environment values alone does not change a password stored in PostgreSQL. Rotate the actual role password through an interactive `psql` password prompt using an authorized administrator, then update the matching secret-manager value and restart the affected client/service.
- Rotate one role at a time and coordinate the database change with its consumers. Verify migration/grant access with the migrator and application access with the runtime login before closing the maintenance window. Keep bootstrap credentials available only to operators who need them.
- If a credential is exposed, rotate that database role itself first, update its secret, restart affected services, and review database logs and access. Do not grant runtime administrator or migration privileges as a workaround.

## Data Protection PFX and key ring

- The API persists Data Protection keys in the `finbudget_dataprotection_keys` volume and protects them with `./.secrets/dataprotection.pfx`; its password is supplied separately. Back up both the PFX and key-ring volume together, and protect those backups as secrets.
- The current application configures one certificate. Do not replace or discard the PFX while existing key-ring entries may still require it. A certificate change needs an application transition that can unprotect with the old certificate and protect with the new one, plus a tested restore plan. Retain the old PFX and key-ring backup until old protected data and keys are no longer needed.
- For recovery, restore the matching PFX and key-ring volume from the same known-good backup, then restart the API and verify it can read existing protected data. Never delete or recreate the key-ring volume as a rotation shortcut; losing its keys can invalidate cookies or make protected data unreadable.
- If the PFX password is exposed, treat the certificate as exposed. Plan a supported certificate transition; changing only the password environment value does not re-encrypt the existing key ring.

## TLS certificate

- TLS is a separate identity and lifecycle from the Data Protection PFX. The Compose API listener is HTTP; terminate TLS at the approved reverse proxy/load balancer, or configure a separately managed HTTPS listener if deployment requires it.
- Store and rotate the TLS certificate and private key at that TLS termination point. Validate the new chain and hostname, reload the TLS service, and verify HTTPS before retiring the previous TLS certificate. Do not use the Data Protection PFX as the public TLS certificate or change the Data Protection key ring during a TLS-only rotation.
