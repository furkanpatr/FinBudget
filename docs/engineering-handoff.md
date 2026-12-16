# FinBudget engineering handoff

## 2026-12-13 · Phase A and F01

Base `main` at `ab2fcebde65ab0f07a84b8aff647662eb19a9f3e`, tracking
`FinBudget`. All work remains **uncommitted and unpushed**.
The 17 initial files matched the phase A patch before these edits. Do not
reapply that patch. The API still has 35 routes and 10 business tables.
Migration 004 is new. Scripts 001–003 remain unchanged.

### F21 · Verified locally

GPT-6.2 Sol and Codex reviewed and extended the payment tests in
`tests/FinBudget.Api.Tests` (RecurringPaymentIntegrationTests,
FuturePaymentIntegrationTests, FuturePaymentRollbackIntegrationTests,
PaymentTestDatabase). The due parent advances despite the pre-existing
occurrence. Two competing requests must both wait on the same locked row
before release. The tests inspect the resulting payment and history.
Cancellation after a history insert leaves both state and history unchanged.
The five focused cases also passed two additional runs. Timing checks
require visibility into the test role's PostgreSQL sessions.

### F23 · Verified locally

GPT-6.2 Sol and Codex worked on `tools/FinBudget.Migrations`,
`tools/FinBudget.Migrations.Tests`, [F23](F23.md) and the CI workflow.
The previous runner accepted a same-name unique index on the wrong key.
Preflight now checks both key columns and the predicate. The harness
exhausted a 20-connection cluster, so it now releases connections without
pooling. All eight fixture groups passed, including historical upgrades,
reruns, rollback, invalid histories, index drift, 004 and competing runs.
The checks cover selected schema objects. They cannot reconstruct SQL
history or guarantee arbitrary schema equivalence.

### F24 · Test isolation verified locally

GPT-6 Luna, GPT-6.2 Sol and Codex worked on README, the CI workflow,
FinBudget.Api.csproj, tools/run-integration-tests.ps1,
tools/test-integration-runner.ps1, CustomWebApplicationFactory,
TestDatabaseConnection and TestDatabaseConnectionTests. The mock runner
checked target rejection, permission flags and environment restoration
after success and failure. A same-shell simulation used two new synthetic
databases. After 90 Debug tests, the main stand-in had zero users and
the test target had 83. Real User Secrets and production certificate
startup were not exercised. Test hosts use ephemeral Data Protection keys.

### F01 · Verified locally, live rollout pending

The owner approved rejecting amounts outside 0.01–99999999.99 or not
exactly representable in cents. GPT-6.2 Sol implemented MoneyIntegrationTests,
GPT-6 Luna updated the five endpoint files, and Codex integrated the changes,
including Helpers/Money*, six request models, Program.cs, MoneyBindingTests,
004, tools/check-income-amounts.sql, migration runner and fixtures, and README.
Three initially failing binding cases exposed decimal rounding before
validation. Five HTTP cases then exposed Development returning 500 on bad
binding. Request binding now consistently returns 400. The five resource
tests exercise eight amounts on both POST and PUT and compare database rows.

Run the [read-only profile](../tools/check-income-amounts.sql) before a
separately authorized live upgrade. A failed preflight requires owner review.
No existing database was accessed. The database constraint checks the
stored value after numeric conversion. Direct SQL can still round inputs.

### Dependency fix and verification

Codex pinned Microsoft.Bcl.Cryptography 10.0.16 in FinBudget.Api.csproj
to resolve NU1903 from the JWT dependency chain. Revisit the direct reference
when upgrading IdentityModel. This addresses one advisory, not all of F29.

Windows, .NET SDK 10.0.405, runtime 10.0.16, PostgreSQL 18.6.
Release build passed with zero warnings and errors. All 102 xUnit cases
passed, including the prior 90. VSTest reported a temporary artifacts
directory fallback. The runner mock, Compose configuration and Git diff
checks passed. Docker Desktop was stopped. Only the base commit has a
verified GitHub Actions result. Temporary clusters were stopped and no
database cleanup was requested.

## 2026-12-13 · F02 verified locally

The owner approved paid-record protection and delegated the pending-history
policy. Codex implemented the guard in Endpoints/FuturePaymentEndpoints.cs
and the legacy regression in FuturePaymentIntegrationTests.cs. GPT-6.2 Sol
added FuturePaymentMutationRaceTests.cs. GPT-6 Luna drafted
FuturePaymentProtectionTests.cs, which Codex revised to use independent
owner and non-owner clients and check protected records.

The original PUT returned 200 for a paid row without history. PUT and DELETE
now lock the owned row and use a second Read Committed statement to test
pending status and absence of history after any wait. Existing events lack
amount and category snapshots, so even a first postponement protects the
details and link from subsequent edits or deletion. Further postponement
and payment remain possible. No cancellation or correction flow was added.
The guard applies to the API. Direct database clients can bypass it.

Migration 005_future_payment_history_lookup.sql adds the lookup index.
tools/FinBudget.Migrations.Tests/Program.cs checks the index, and README
documents the contract, write-lock window and rollback precautions.
Scripts 001–004 were left intact. No live migration was run.

Release build passed without warnings. All 118 tests passed on isolated
PostgreSQL 18.6, including 16 new cases. All eight ordered race cases
passed two extra runs. All eight migration groups and git diff --check
passed. DELETE success paths exercised disposable synthetic rows only.
The temporary clusters were stopped. No commit or push. Docker runtime
and remote CI remain unverified for this working tree.

## 2026-12-13–14 · F04 verified on local PostgreSQL

Codex implemented Database/Roles/bootstrap.sql and grants.sql, Compose,
the CI installation matrix, the migration CLI and MigrationRunner changes,
tools/test-runtime-permissions.sql, README and the [operator guide](F04.md).
GPT-6.2 Sol implemented Database/Roles/verify.sql. GPT-6 Luna updated
tools/run-integration-tests.ps1 and tools/test-integration-runner.ps1.
Codex reviewed both and added isolation of Compose credentials.

Bootstrap owns the database, finbudget_migrator owns public and its tables,
and finbudget_runtime uses an explicit access list. Test database creation
is a separate administrator step. DbUp initially failed with SQLSTATE 42501
because its default schema creation requires database CREATE. The migration
executor now resolves the pre-provisioned public schema instead. No change
to 001–005 was needed. Run grants and verification after migrations.

Two separate PostgreSQL 18.6 clusters passed 118/118 Release cases each
under the runtime login. The empty database ran five migrations. Ownership
conversion on an existing five-script database preserved a synthetic income
of 125.67 and reran zero scripts. Eight migration groups passed separately.
Eight prohibited operations were rejected. A deliberate excess UPDATE grant
failed verification, and reconciliation restored the expected permissions.
A new table was inaccessible by default. The mock runner and Compose config
checks passed. Docker Desktop was stopped. Image startup, the new remote CI
matrix and any existing live volume have not been verified. No live grants,
credential rotations, commits or pushes were performed.

One Debug wrapper run failed in the pay rollback test. Its first failure
details were incomplete, so the cause remains open. A clean repeat passed
118/118, restored both connection settings and reran both rollback cases
three times successfully without changing assertions or timeouts. Capture
the full assertion and lock timing if it recurs.

## 2026-12-14 · F06 implemented, staging verification pending

GPT-6.2 Sol drafted Middleware/PublicationBoundary.cs, its Program.cs hookup
and tools/test-publication.sh. GPT-6 Luna wrote [secret procedures](F06-secrets.md).
Codex reviewed and integrated the boundary, added compose.tls.yaml,
deploy/nginx.conf, workflow checks, README instructions, PublicationBoundaryTests,
and password handling in compose.yaml, Program.cs, the migration CLI and
both PowerShell integration scripts. Base Compose stays on loopback HTTP.
The optional proxy accepts TLS on loopback 443 and has no database network.

37 targeted Release tests and the PowerShell mock passed. Both Compose
configurations and Bash syntax passed. Production refused a missing PFX.
On a dedicated PostgreSQL 18 cluster the migrator ran five scripts and a
local Kestrel process registered a synthetic user with distinct semicolon
passwords. The simulated proxy sent the correct host (201) and an invalid
one (400). No TLS was involved in that local Kestrel test.

Docker Desktop was unavailable. The NGINX handshake, port inspection and
certificate renewal still need the Linux CI smoke run and staging checks.
No public listener, live credential change, commit or push was made.

### Next

Retain the F06 staging gate. F07 covers registration and login policy.
Keep AWS deployment deferred. No commit, push, data removal or changes
to applied migrations without explicit approval.
