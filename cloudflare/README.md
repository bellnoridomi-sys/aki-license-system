# AKI License — Cloudflare Workers + D1

> **Cloudflare deployment:** Worker uploaded as `aki-license-worker`; public endpoint is `https://aki-license-worker.aki-license-api.workers.dev`. The D1 database and schema are provisioned. Before production cutover, set Worker secrets, import the Render data, and verify the Python client's legacy device-ID compatibility.

This folder contains the Cloudflare replacement for the current Render Flask/PostgreSQL service. The Worker preserves the existing storefront, admin review workflow, and public verification endpoint.

## Routes kept compatible

- Storefront: /store, /store/register, /store/login, /store/orders, /store/account
- Admin: /admin/login, /admin, /admin/orders, /admin/customers
- Python license API: POST /api/verify

The verification request continues to accept the existing fields:

    {"key": "AKI-...", "device_id": "stable-device-id"}

Updated clients should also send hardware_id. The first successful activation binds the stable device ID and the Windows MachineGuid-derived HWID. The Worker returns a signed Ed25519 lease for offline fallback. The current Admin page generates online keys in D1; the separate private offline license-issuing generator is not part of this first migration scaffold. Offline mode means using a previously online-verified signed lease for up to 72 hours, not creating or activating a brand-new key while disconnected. New key issuance, first activation, renewal, and revocation still require the API/D1.

## 1. Create a D1 database and Worker

1. Sign in to the Cloudflare dashboard.
2. Create a D1 database named aki-license-db (or run npx wrangler d1 create aki-license-db after Wrangler login).
3. Copy its database ID.
4. Replace REPLACE_WITH_D1_DATABASE_ID in wrangler.toml with that ID.
5. Open a terminal in this cloudflare folder and run:

    npm install
    npx wrangler login
    npx wrangler d1 execute aki-license-db --remote --file=./schema.sql

Then add the required Worker secrets (these are not stored in Git):

    npx wrangler secret put AKI_ADMIN_USERNAME
    npx wrangler secret put AKI_ADMIN_PASSWORD
    npx wrangler secret put SESSION_SECRET
    npx wrangler secret put LEASE_PRIVATE_KEY_PKCS8_B64

Generate SESSION_SECRET locally:

    py -c "import secrets; print(secrets.token_urlsafe(48))"

Generate the Ed25519 lease keys locally:

    py -m pip install cryptography
    py ./scripts/generate_lease_keys.py

The script prints two values:
- PRIVATE key: paste into Cloudflare secret LEASE_PRIVATE_KEY_PKCS8_B64. Keep it secret and never put it in the Python tool.
- PUBLIC key: safe to embed in the Python client.

Deploy:

    npx wrangler deploy

After deployment, test:

- https://YOUR-WORKER.workers.dev/healthz
- https://YOUR-WORKER.workers.dev/store
- https://YOUR-WORKER.workers.dev/admin/login

Optional QR settings:
- PAYMENT_QR_PAGE_URL defaults to the existing IBB QR page.
- PAYMENT_QR_IMAGE_URL can be set to a direct image URL if you have one.
- OFFLINE_LEASE_HOURS defaults to 72 and is capped at 72.

## 2. Migrate the existing Render database

The Render database currently contains 15 licenses, 3 customer accounts, and 6 orders. The Free database is scheduled to expire on **December 26, 2026**, so export it before then. Do not delete the Render database until the Cloudflare import has been verified.

1. In the Render dashboard, open the aki-license-db-6hrg PostgreSQL database.
2. Copy its External Database URL. Keep it private; do not send it in chat or commit it to Git.
3. In a local PowerShell window, open this cloudflare folder and set the URL only in that terminal:

    $env:DATABASE_URL = "PASTE_RENDER_EXTERNAL_DATABASE_URL_HERE"
    py -m pip install "psycopg[binary]"
    py ./scripts/export_render_to_d1.py

The export creates two local files in this folder:
- migration.sql contains the existing license and order data, including issued keys.
- customer-reset-codes.csv contains one-time password-reset codes for the 3 legacy customers.

These files are sensitive and are excluded by .gitignore. Do not upload them to GitHub or share them publicly.

The old customer password hashes use Werkzeug scrypt. The Worker intentionally does not try to verify those old hashes under the Workers Free CPU budget. It preserves usernames, Discord fields, orders, issued keys, and licenses, but requires each imported customer to set a new password using their one-time reset link. Reset links expire after 7 days.

Import after schema.sql has already been applied:

    npx wrangler d1 execute aki-license-db --remote --file=./migration.sql

Send each customer only their own link from customer-reset-codes.csv. Replace YOUR-WORKER with the deployed Worker hostname in the link.

After import, check the Admin pages and confirm the counts are 15 licenses, 3 customers, and 6 orders. Also test one old license against /api/verify before switching your Python tool.

## 3. Configure the Python tool

Open cloudflare/python/aki_license_client.py and set:

- API_URL to https://YOUR-WORKER.workers.dev/api/verify
- PUBLIC_KEY_B64 to the PUBLIC key printed by generate_lease_keys.py

Install the client dependency:

    py -m pip install cryptography

Import the helper into your AKI program and call aki_license_guard() before starting the protected features. The sample helper stores its device ID at APPDATA/AKI/device.id, but this is a template convention and has not yet been confirmed as the path used by every older AKI client. To preserve an already-activated key, the final integration must reuse the exact device_id generation and storage logic from the current Python tool; do not delete or replace its existing device identifier. The updated client additionally reads the Windows MachineGuid to bind HWID.

The client saves a signed lease in APPDATA/AKI/license.lease.json. When the API is unavailable, it can verify the signed lease locally for up to 72 hours, never beyond the license expiry. If the API returns a definitive denial (revoked, expired, wrong device, or wrong HWID), the client blocks immediately rather than using its cached lease.

A copied lease cannot be used on another machine because the signed payload is bound to the device ID and hardware hash. Offline operation cannot learn about a server-side revocation until reconnecting; the maximum stale window is the remaining lease duration. A user who can patch their local Python executable can still bypass local checks, so this is protection against forged license files and casual sharing, not perfect anti-tamper.

## 4. Important cutover notes

- Keep the Render API and database alive while testing Cloudflare.
- Update customer tools to the new Worker URL only after health, admin login, storefront, imported orders, and API verification pass.
- Previously activated legacy licenses with no hardware_hash can still verify online using key + device_id. New key activation requires the updated HWID-aware client; once a license is hardware-bound, clients must send hardware_id. The signed offline lease also requires the updated client.
- Existing activated licenses keep their original device_hash. The first updated client using that same device ID binds hardware_hash.
- The Admin license list includes extend and Reset máy actions. Reset máy clears only the device/HWID binding; it does not restart the license timer. The next activation request binds the new device.
- If Windows is reinstalled or MachineGuid changes, HWID may change and require the admin-side Reset máy action. Do not delete Render until this migration has been validated.
- Cloudflare Workers Free is not an unlimited SLA: it has a daily request and CPU allowance, and D1 has daily row-read/write and storage limits. Review the official plan limits if usage grows.
