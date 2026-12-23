# FinBudget

**English** · [Türkçe](README.tr.md)

![C#](https://img.shields.io/badge/C%23-68217A?style=flat) ![.NET 10](https://img.shields.io/badge/.NET%2010-512BD4?style=flat&logo=dotnet&logoColor=white) ![PostgreSQL](https://img.shields.io/badge/PostgreSQL-336791?style=flat&logo=postgresql&logoColor=white) ![Docker](https://img.shields.io/badge/Docker-086DD7?style=flat&logo=docker&logoColor=white) ![xUnit](https://img.shields.io/badge/xUnit-38516B?style=flat)

Track income and expenses, see how installment payments affect your monthly budget, and check upcoming bills in one dashboard. FinBudget is an open-source personal budgeting app for mobile and desktop browsers.

[Device edition](docs/device.md) · [Server setup](docs/setup.md) · [API](docs/api.md) · [Privacy](PRIVACY.md) · [Contributing](CONTRIBUTING.md) · [MIT license](LICENSE)

![FinBudget demo dashboard showing monthly totals, transactions and installment details](assets/finbudget-dashboard.jpg)

## Choose an edition

| Feature | Device edition | Server edition |
| --- | --- | --- |
| Best for | Working offline on one device | Accessing the same account from multiple devices |
| Storage | An encrypted vault in your browser profile | A PostgreSQL database on your own server |
| Requirements | HTTPS or localhost for the initial load | ASP.NET Core 10 and PostgreSQL 18 |
| Connectivity | Works offline after the initial load | Requires a connection to your server |

## What you can do

| Task | How FinBudget helps |
| --- | --- |
| Plan a monthly budget | Record income and expenses, set spending limits by category, and track savings goals. |
| Manage bills | Schedule one-time and recurring payments, postpone them, mark them as paid, and review payment history. |
| Track installments | Name your [accounts and cards](docs/installments.md) and spread a purchase over several months. No card number is required. |
| Import transactions | Read receipts, invoices and statements [on your device](docs/device.md#ekstre-fiş-ve-fatura). Review skipped rows, classify transfers, check possible duplicates and undo recent imports. The [server edition](docs/expense-imports.md) also supports CSV. |
| Manage your account | Export your data as JSON, download income and expenses as CSV, or delete your account. |

FinBudget does not connect to your bank. Marking a payment as paid only updates your records.

## Try the device edition on your computer

With Node.js 24 and Python 3 installed, run these commands from the repository root.

```sh
npm ci --prefix tools/document-libs --ignore-scripts --omit=optional
node tools/build-local.mjs
python -m http.server 4173 --bind 127.0.0.1 --directory artifacts/local
```

[Open the dashboard](http://127.0.0.1:4173/), wait for the offline readiness message, then create your vault. Serve only the `artifacts/local/` directory. Opening the HTML file directly will not work.

**Back up your vault.** There is no central password reset. Download a backup before clearing browser data or switching devices. The [device guide](docs/device.md) covers mobile setup and backups.

## Try the server edition

1. Follow the [local or Docker setup guide](docs/setup.md). FinBudget uses ASP.NET Core 10 and PostgreSQL 18. The API also serves the web dashboard.
2. Open the dashboard for your setup, either [local](http://localhost:5099/) or [Docker](http://localhost:8080/).
3. Select **Örnek paneli incele** (Explore the demo) to try the app without an account. Refreshing the page clears your demo changes.
4. Create an account to save your own records. When you first sign in, generate a recovery code in **Ayarlar** (Settings) and store it somewhere safe.

You host this edition yourself. Hosting costs depend on the infrastructure you choose.

### Add the dashboard to your home screen

Open the dashboard over HTTPS and select **Ana ekrana ekle** (Add to Home Screen). You can also use Safari’s Share menu on iPhone or Chrome’s menu on Android. When you launch the app from its icon, **Bu cihazda 30 gün açık kal** (Stay signed in on this device for 30 days) is selected by default. Turn it off on shared devices.

### Data stored on the server

The server running your installation stores account details and budget records. The [privacy notice](PRIVACY.md) explains what stays on your device, how document imports and notifications work, and what gets deleted.

## Development and operations

Before publishing the device edition, [configure the contact address](docs/device.md#başvuru-kanalı) and run `node tools/check-device.mjs --release`. Then complete the [mobile and Cloudflare checks](docs/release-checklist.md#cihaz-sürümü).

The detailed guides are in Turkish.

- [Setup, testing, and HTTPS](docs/setup.md)
- [Oracle ARM64, PostgreSQL, and DuckDNS setup](docs/oracle.md)
- [Database roles](docs/database-roles.md) and [schema migrations](docs/database-migrations.md)
- [Managed PostgreSQL](docs/managed-postgresql.md) and [keys, backups, and recovery](docs/secret-management.md)
- [API usage](docs/api.md) and [contributing guidelines](CONTRIBUTING.md)
- [Reporting a security vulnerability](SECURITY.md)
- [Terms of use](wwwroot/terms.html) and [personal data controls](docs/privacy-operations.md)
- [Third-party packages and licenses](THIRD-PARTY-NOTICES.md)
- [Release checklist](docs/release-checklist.md)

Run integration tests only in a dedicated PostgreSQL environment with synthetic data. Before upgrading an existing database, verify your backup by restoring it in a separate environment.

## License

FinBudget’s source code is available under the [MIT license](LICENSE). You may use it commercially, modify it, and redistribute it. Keep the copyright and permission notices in all copies or substantial portions of the software. Third-party dependencies retain their own licenses.
