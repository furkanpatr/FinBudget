# FinBudget

A REST API for personal finance management, built with **ASP.NET Core (.NET 10)** and **PostgreSQL**.

The application supports expense tracking, income management, monthly budgets, recurring payments, future payments, and financial reporting.

## Tech Stack

- **Backend:** C#, ASP.NET Core Minimal APIs
- **Database:** PostgreSQL, Npgsql
- **Migrations:** DbUp
- **Authentication:** JWT
- **Testing:** xUnit, ASP.NET Core Integration Testing
- **Containerization:** Docker, Docker Compose

## Features

### Authentication
- User registration and login
- Password hashing
- JWT authentication and user-scoped access
- Centralized JWT user ID extraction using a reusable helper

### Financial Management
- Expense and income CRUD operations
- Category-based monthly budget limits
- Input validation and duplicate prevention

#### Amounts on create and update

Income, expense, budget limit, future payment and recurring payment requests
accept amounts from `0.01` through `99999999.99` inclusive. The amount must
be exactly representable in cents. For example, `1.230` stores `1.23`.
Sending `{"incomeCategoryId":1,"amount":1.005,"date":"2026-12-13"}` to
`POST /api/incomes` returns HTTP 400 without inserting a row. Clients should
validate the original decimal value before submitting it. Do not rely on
database rounding.

Before applying migration 004 to an existing installation, run the read-only
[income count query](tools/check-income-amounts.sql) on the intended database.
If invalid values exist, 004 stops without changing them. Review them with
the data owner before retrying. A failed 004 does not undo earlier successful
migrations. Existing rounded amounts cannot be reconstructed from the stored
values. Schedule the table constraint check during a suitable maintenance
window. Keep the constraint in place during an application rollback and
retain write validation, since older clients may submit fractions of a cent.

### Payment Management
- Weekly, monthly, and yearly recurring payments
- Automatic generation of due payments
- Future payment tracking, postponement, and payment history
- Transaction-based payment operations
- PostgreSQL row-level locking for payment and postponement operations
- Duplicate payment processing protection
- Month-end date handling for recurring payments
- Leap-year-aware recurring payment scheduling

#### Future payment changes

For valid requests to `/api/future-payments/{id}`, the owner can use PUT
and DELETE only while the payment is pending and has no history.

| State | PUT / DELETE | PATCH pay / postpone |
| --- | --- | --- |
| Pending, no history | 200 | 200 |
| Pending after postponement | 409 | 200 |
| Paid, including legacy rows without history | 409 | 400 |
| Missing or owned by another user | 404 | 404 |

Authentication is required. Postponement still requires a later date.
For example, after a successful `PATCH /api/future-payments/42/postpone`,
`DELETE /api/future-payments/42` returns HTTP 409 with the following body.

```json
{"message":"Ödenmiş veya işlem geçmişi bulunan bir ödeme değiştirilemez ya da silinemez."}
```

Clients should refresh the payment after a conflict. An outstanding payment
can still be postponed again or paid. The API does not mark it paid to
simulate cancellation. History lacks amount, category and payment method
snapshots, so changing those details would obscure the original obligation.
All four operations lock the same owned payment before changing it.

### Financial Reports
- Income and expense summaries
- Category-based reports
- Weekly and monthly comparisons
- Custom date range reports
- Financial discipline score

## API Overview

| Resource | Base Route |
|---|---|
| Authentication | `/api/auth` |
| Expenses | `/api/expenses` |
| Income | `/api/incomes` |
| Budget Limits | `/api/budget-limits` |
| Recurring Payments | `/api/recurring-payments` |
| Future Payments | `/api/future-payments` |
| Reports | `/api/reports` |

The API provides standard CRUD operations and dedicated endpoints for payment processing, postponement, recurring payments, and financial reports.

## Getting Started

### Requirements

- .NET 10 SDK
- PostgreSQL

### 1. Configure the application

Create a dedicated PostgreSQL 18 database named `finbudget` and follow the
[role provisioning guide](docs/F04.md) before running the API. For an
existing database or Compose volume, use the explicit conversion procedure.

Store the connection string and JWT secret using .NET User Secrets:

```powershell
dotnet user-secrets set "ConnectionStrings:DefaultConnection" "Host=localhost;Database=finbudget;Username=finbudget_runtime;Password=YOUR_RUNTIME_PASSWORD" --project FinBudget.Api.csproj

dotnet user-secrets set "Jwt:Key" "YOUR_LONG_RANDOM_JWT_SECRET" --project FinBudget.Api.csproj
```

Replace the placeholder values with your own credentials and secret.

If you configured this project before the rename, update the database name in
the existing `ConnectionStrings:DefaultConnection` user secret to `finbudget`.
Replace any prior administrator login with the runtime credentials. The User Secrets ID is unchanged.

### 2. Apply database migrations

Database migrations are managed using **DbUp**.

```powershell
$previousMigrationsConnection = $env:FINBUDGET_MIGRATIONS_CONNECTION
$previousAllowMainDb = $env:FINBUDGET_ALLOW_MAIN_DB

try {
    $env:FINBUDGET_MIGRATIONS_CONNECTION = "Host=localhost;Database=finbudget;Username=finbudget_migrator;Password=YOUR_MIGRATOR_PASSWORD"
    $env:FINBUDGET_ALLOW_MAIN_DB = "YES"

    dotnet run --project tools/FinBudget.Migrations/FinBudget.Migrations.csproj
    if ($LASTEXITCODE -ne 0) {
        throw "Database migration failed (exit code $LASTEXITCODE)."
    }
}
finally {
    $env:FINBUDGET_MIGRATIONS_CONNECTION = $previousMigrationsConnection
    $env:FINBUDGET_ALLOW_MAIN_DB = $previousAllowMainDb
}
```

This example explicitly opts in to migrations on the main `finbudget` database. Review the connection target before running it. The `finally` block restores the prior values of both environment variables. If either was unset before the example, PowerShell clears it when assigned `$null`.

After migration, run [grants and verification](docs/F04.md) before starting
the API. Compose runs both steps automatically.

Migration files:

- `001_initial_schema.sql` — Database tables and constraints
- `002_seed_reference_data.sql` — Initial categories and payment methods
- `003_recurring_payment_schedule_day.sql` — Recurring payment schedule day support
- `004_income_amount_check.sql` — Reject invalid income amounts after checking existing rows
- `005_future_payment_history_lookup.sql` — Index payment history by payment ID

Migration 005 waits up to five seconds to acquire its lock. Schedule the
index build during a maintenance window as it can block history writes
until completion. The index can remain in place on application rollback.
Older API versions lack the mutation guard, so restrict PUT and DELETE
before rolling back to one.

Applied migrations are tracked automatically to prevent duplicate execution.


The migration runner supports both local PostgreSQL and the Docker Compose PostgreSQL service.
It requires `FINBUDGET_ALLOW_DOCKER_DB=YES` for the Compose database host
and `FINBUDGET_ALLOW_MAIN_DB=YES` for migrations targeting `finbudget`.

### 3. Run the API

```powershell
dotnet run --project FinBudget.Api.csproj
```

## Docker Setup

The application supports containerized deployment using Docker Compose.

### Requirements

- Docker Desktop
- Docker Compose
- A password-protected Data Protection certificate at `.secrets/dataprotection.pfx`

The certificate must be created locally and is excluded from Git and Docker build contexts.

### Create the Data Protection Certificate

If you already have `.secrets/dataprotection.pfx`, reuse it and skip this step.

Run the following commands in PowerShell to create a local, password-protected X.509 certificate:

```powershell
New-Item -ItemType Directory -Path ".secrets" -Force | Out-Null

$dpCert = New-SelfSignedCertificate -Type DocumentEncryptionCert -Subject "CN=FinBudget DataProtection" -CertStoreLocation "Cert:\CurrentUser\My" -KeyExportPolicy Exportable -KeyAlgorithm RSA -KeyLength 3072 -HashAlgorithm SHA256 -NotAfter (Get-Date).AddYears(2)

$pfxPassword = Read-Host "PFX certificate password" -AsSecureString

Export-PfxCertificate -Cert $dpCert -FilePath ".secrets/dataprotection.pfx" -Password $pfxPassword
```

Store the PFX password securely and restrict access to the `.secrets` directory.

Back up the certificate and password securely. Existing encrypted Data Protection keys may become unreadable if the original certificate or its private key is lost.

Never commit the PFX file, its password, or Data Protection key backups to Git.

### Configure Environment Variables

Set the following variables in the same PowerShell terminal:

```powershell
$env:FINBUDGET_POSTGRES_PASSWORD = [System.Net.NetworkCredential]::new("", (Read-Host "PostgreSQL password" -AsSecureString)).Password

$env:FINBUDGET_MIGRATOR_PASSWORD = [System.Net.NetworkCredential]::new("", (Read-Host "Migrator password" -AsSecureString)).Password
$env:FINBUDGET_RUNTIME_PASSWORD = [System.Net.NetworkCredential]::new("", (Read-Host "Runtime password" -AsSecureString)).Password

$env:FINBUDGET_JWT_KEY = [Convert]::ToBase64String([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(48))

$env:FINBUDGET_DP_CERT_PASSWORD = [System.Net.NetworkCredential]::new("", (Read-Host "PFX certificate password" -AsSecureString)).Password
```

Use three distinct database passwords. Each service password must have at
least 24 characters. Reuse the provisioned values on restart. Follow
[F04](docs/F04.md) before using a volume created by an earlier release.
The PFX password must match the certificate stored in `.secrets/dataprotection.pfx`.
Reuse the previous JWT key if you need existing tokens to remain valid until they expire.

### Start the Application

Compose uses `finbudget` as its project name and creates dedicated volumes for
PostgreSQL and Data Protection keys. Stop any previous instance using port 8080
before starting FinBudget. Its database and key volumes can be kept for backup.

```powershell
docker compose up -d --build api
```

Compose starts PostgreSQL, runs migrations as the schema owner, applies
grants and checks the runtime account before starting the API.

API address: `http://localhost:8080`

### Optional HTTPS staging

The base Compose file remains local HTTP. For a dedicated staging installation,
use the [TLS override](compose.tls.yaml) together with the base file. Do not
start a second stack against a running installation or its volumes. Follow
the [role setup](docs/F04.md) first for any existing database.

1. Provide the usual Compose settings and Data Protection PFX. Install a
   separate server certificate chain and matching private key at
   `.secrets/tls/fullchain.pem` and `.secrets/tls/privkey.pem`.
2. Set `FINBUDGET_PUBLIC_HOST` to the single DNS name covered by the certificate.
   Use only a hostname, without scheme, path or port. Check that the dedicated
   Docker subnet `172.30.249.0/29` is available. The proxy is the only trusted
   peer at `172.30.249.2`. The API uses `172.30.249.3` on that network.
3. Validate the merged configuration and start the proxy with its dependencies.

```powershell
docker compose -f compose.yaml -f compose.tls.yaml config --quiet
if ($LASTEXITCODE) { throw "Invalid TLS configuration" }
docker compose -f compose.yaml -f compose.tls.yaml up -d --build proxy
```

Only the proxy publishes a port, bound to `127.0.0.1:443` by default.
Keep that binding for local staging. A separately approved external deployment
must explicitly select a host interface with `FINBUDGET_TLS_BIND`, restrict
ingress to TCP 443 and verify the boundary from another machine. Do not
attach other workloads to these networks. The database network is internal.
NGINX terminates TLS, replaces forwarded protocol and strips untrusted client
address headers. Kestrel checks the socket peer, Host and HTTPS assertion
before routing. This mode does not provide a client IP for rate limiting.
Do not enable automatic forwarded-header processing.

Compose passes each .NET service a separate `FINBUDGET_DB_PASSWORD`.
NpgsqlConnectionStringBuilder encodes the value, including semicolons.
Leave this override unset for normal local User Secrets connections.
See [credential lifecycle](docs/F06-secrets.md). In an isolated CI checkout,
[the HTTPS smoke test](tools/test-publication.sh) checks certificate trust,
registration, host rejection, port isolation and TLS certificate renewal.

### Check Container Status

```powershell
docker compose ps -a
```

### View API Logs

```powershell
docker compose logs --tail 30 api
```

### Stop the Application

```powershell
docker compose down
```

Named Docker volumes preserve database records and Data Protection keys between container restarts.

Do not use `docker compose down -v` unless you intentionally want to remove the associated persistent volumes.

### Security Notes

- PostgreSQL is not exposed to the host.
- The API is bound to `127.0.0.1:8080`.
- The API runs as a non-root user.
- Data Protection keys are stored in a persistent volume.
- Newly generated Data Protection keys are protected using an X.509 certificate.
- Local certificates and private secrets are excluded from source control.

## Automated Testing

The integration suite exercises real PostgreSQL-backed API behavior, including:

- Authentication and authorization
- Expense, income, and budget operations
- Recurring and future payments
- Concurrent payment requests and payment history
- Handling of already-existing due occurrences
- Transaction rollback when an update fails
- Payment postponement consistency
- Month-end and leap-year date calculations
- Financial reports and validation
- User-scoped data access

Tests use an isolated PostgreSQL database named `finbudget_automated_test`.

Create it separately with the test cluster administrator. The migration
runner no longer creates databases. Complete [role setup](docs/F04.md)
on that cluster and set the two connections below for least-privilege runs.

Run the complete test suite:

```powershell
.\tools\run-integration-tests.ps1
```

By default, the script reads the API's `ConnectionStrings:DefaultConnection` from User
Secrets, accepts only a safe loopback host (`localhost` or `127.0.0.1`), and
uses those credentials with the database name changed to
`finbudget_automated_test`. The legacy single-login fallback requires
migration rights. Never grant them to the API role.

To use a different local PostgreSQL instance, explicitly set
`FINBUDGET_TEST_CONNECTION` to a connection string whose host is exactly
`localhost` or `127.0.0.1` and whose database is exactly
`finbudget_automated_test`:

```powershell
$previousTestConnection = $env:FINBUDGET_TEST_CONNECTION
$previousTestMigrator = $env:FINBUDGET_TEST_MIGRATIONS_CONNECTION
try {
    $env:FINBUDGET_TEST_CONNECTION = "Host=127.0.0.1;Database=finbudget_automated_test;Username=finbudget_runtime;Password=YOUR_TEST_RUNTIME_PASSWORD"
    $env:FINBUDGET_TEST_MIGRATIONS_CONNECTION = "Host=127.0.0.1;Database=finbudget_automated_test;Username=finbudget_migrator;Password=YOUR_TEST_MIGRATOR_PASSWORD"
    .\tools\run-integration-tests.ps1
    if ($LASTEXITCODE -ne 0) {
        throw "Integration test run failed (exit code $LASTEXITCODE)."
    }
}
finally {
    $env:FINBUDGET_TEST_CONNECTION = $previousTestConnection
    $env:FINBUDGET_TEST_MIGRATIONS_CONNECTION = $previousTestMigrator
}
```

The explicit target is validated before network access. The runner temporarily
passes the validated connection to the migration and test processes and restores
its prior environment values afterward. `FINBUDGET_MIGRATIONS_CONNECTION` alone
does not select the test database. Direct `dotnet test` uses the same
`FINBUDGET_TEST_CONNECTION` setting or the safe User Secrets fallback.

See the [GitHub Actions runs](.github/workflows/ci.yml) for the CI configuration and run history.

## Continuous Integration (CI)

FinBudget uses GitHub Actions to automatically
validate changes pushed to the main branch and
pull requests targeting main.

The CI pipeline includes:

- Gitleaks secret scanning
- .NET 10 dependency restoration and Release build
- PostgreSQL 18 fresh and existing single-owner installations
- Role ownership, effective permissions and denied runtime actions
- Automated DbUp database migrations
- xUnit integration tests
- Docker API image build
- Docker migration image build

The pipeline uses temporary test credentials
and generates a random JWT signing key.

**First CI execution: Successful.**

## Security

- Hashed user passwords
- JWT-protected endpoints
- User-scoped financial records
- Parameterized SQL queries
- Transaction-based payment operations
- PostgreSQL row-level locking for critical payment actions
- Secrets and connection strings stored outside source control
- JWT issuer and audience validation
- Startup validation of JWT configuration
- Minimum 256-bit JWT signing key length
- Global exception handling with Problem Details
- Structured JSON logging with UTC timestamps
- Request logging with route templates, HTTP status codes, execution time, and trace IDs
- Sensitive data protection in endpoint error logs

## Project Structure

```text
FinBudget/
├── Endpoints/
├── Helpers/
│   └── UserIdHelper.cs
├── Models/
├── Database/
│   └── Migrations/
│       ├── 001_initial_schema.sql
│       ├── 002_seed_reference_data.sql
│       ├── 003_recurring_payment_schedule_day.sql
│       ├── 004_income_amount_check.sql
│       └── 005_future_payment_history_lookup.sql
├── tests/
│   └── FinBudget.Api.Tests/
│       └── FinBudget.Api.Tests.csproj
├── tools/
│   ├── FinBudget.Migrations/
│   │   ├── FinBudget.Migrations.csproj
│   │   └── Program.cs
│   └── run-integration-tests.ps1
├── Program.cs
├── FinBudget.Api.csproj
├── Dockerfile
├── Dockerfile.migrations
├── compose.yaml
└── .dockerignore

```

## Roadmap

- AWS deployment
- Monitoring and health checks
- Frontend application

## Project Status

**Backend development is ongoing.**

Core financial features, PostgreSQL migrations, payment consistency improvements, recurring payment date handling, and automated integration tests are implemented.

Docker Compose containerization has been implemented and tested locally. Cloud deployment and frontend development are planned for upcoming stages.
