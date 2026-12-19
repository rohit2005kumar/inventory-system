# Ayudravya inventory API

This Express backend uses Prisma and Neon PostgreSQL. Serve the API and Swagger from the same HTTPS domain. The root redirects to /api-docs/ and /openapi.json provides the OpenAPI document.

## Backend structure

The entry point is `server/index.js`. It starts Express and the background workers. Tests import `server/app.js` directly so they can run without starting scheduled jobs.

| Directory | Responsibility |
| --- | --- |
| `server/routes/` | Map HTTP methods and paths to controllers. The main router sets the authentication order. |
| `server/controllers/` | Read request parameters and return JSON, PDF or Excel responses. |
| `server/middleware/` | Verify sessions, origins and webhook tokens. Handle errors centrally. |
| `server/services/` | Execute stock, order, payment, courier, reconciliation and reporting workflows. |
| `server/domain/` | Calculate balances, expand combos, derive availability and filter records. |
| `server/repositories/` | Load orders and consistent warehouse snapshots with Prisma. |
| `server/config/` | Initialize the database, transaction helpers and server settings. |
| `server/jobs/` | Schedule callback processing, tracking recovery and settlement imports. |
| `server/utils/` | Validate quantities, amounts, text and dates. |
| `server/docs/` | Define the OpenAPI document used by Swagger UI. |
| `prisma/` | Store the PostgreSQL schema and migrations. |
| `tests/` | Exercise the API and Swagger against the isolated test database. |

To trace order confirmation, follow `routes/orders.routes.js` → `controllers/orders.controller.js` → `services/orders.service.js` → `services/stock.service.js` under `server/`. The order service owns the transaction. Stock changes use the same transaction client.

## Run from a terminal

For a new installation, copy [.env.example](.env.example) to .env. Preserve any existing .env. Set the Neon DATABASE_URL, run `npm ci` and `npm run build`, then `npm run jwt:init` once to generate a private JWT_SECRET in .env. Run `npm start` and use the Swagger URL printed in your terminal. Keep the terminal open and use Ctrl+C to stop. Restart after editing .env. The API uses real Neon data even in development.

| Connection | Environment values | Swagger address |
| --- | --- | --- |
| Same PC | NODE_ENV=development, HOST=127.0.0.1, PORT=4317, empty API_DOMAIN and APP_ORIGIN | http://127.0.0.1:4317/api-docs/ |
| Same PC plus one trusted Wi-Fi adapter | Keep the same PC settings and set LAN_HOST to the PC's private IPv4 address from ipconfig. Restart after an IP change. | http://YOUR_LAN_IP:4317/api-docs/ |
| Trusted network development | Same values with HOST set to the adapter's IPv4 address, or 0.0.0.0 for all IPv4 interfaces | http://YOUR_LAN_IP:4317/api-docs/ |
| Docker Compose | Set API_DOMAIN to your real DNS hostname. Compose configures the internal host and port and supplies the HTTPS origin | https://YOUR_DOMAIN/api-docs/ |

HOST selects the listening interface. PORT selects the TCP port. A wildcard bind address is not a browser URL. Windows Firewall and network rules may still restrict connections. Avoid sending credentials on untrusted HTTP networks. For public access use HTTPS through a proxy. The included Compose deployment publishes ports 80 and 443 and keeps port 4317 internal. Do not run a second Node process on the same address and port.

For a new installation run `npm run admin:create` once and enter your email and password. For an existing password-only account run `npm run build`, `npm run db`, then `npm run admin:set-email`. The last command prompts for the email, preserves the password and invalidates old sessions. It cannot overwrite an existing email. Restart the API after upgrading.

## Install on your server

The supplied Docker Compose deployment assumes a Linux server with Docker Compose v2, a public DNS name pointing to that server and ports 80 and 443 available for Caddy. It runs a single API instance with background workers. The API is internal to Docker. Neon stores the application data and Caddy uses named volumes for certificates.

1. Copy the source files to the server, including Dockerfile, compose.yaml, Caddyfile and .dockerignore. Exclude .env, .local, node_modules and .git. Keep credentials in the server's secret store or a private server .env.
2. Run **cp shadowfax.env.example .env** on first installation only, then **chmod 600 .env**. Set API_DOMAIN to the real hostname without https:// or a trailing slash. Set DATABASE_URL to the Neon connection string including sslmode=require. Use the pooled URL for the app. The migration command derives the direct endpoint.
3. Set JWT_SECRET to a unique 64-character random hexadecimal key in your server secret store or private .env. On a Linux host with OpenSSL, run `printf '\nJWT_SECRET=%s\n' "$(openssl rand -hex 32)" >> .env` once if the key is absent. Use the same key across restarts. Never send the key to API clients.
4. In the project directory, run these commands in order.

```bash
docker compose build api
docker compose run --rm api npm run db
docker compose run --rm api npm run admin:create
docker compose up -d
docker compose ps
```

The admin command asks for an email, then prompts twice for a hidden password of 12–200 characters. Store it in a password manager. For an existing password-only installation replace the creation step with **docker compose run --rm api npm run admin:set-email**. For already linked accounts skip both commands.

### Sign in

Visit **https://YOUR_DOMAIN/api-docs/**. In **POST /api/auth/login**, choose Try it out, enter the admin email and password and execute. Copy only the returned **accessToken** into **Authorize → BearerAuth**. Swagger adds the Bearer prefix. Execute **GET /api/auth/me** to verify the email and ADMIN role. Keep credentials, responses and generated curl commands private.

The single administrator can access all business operations including stock corrections, orders, payment verification, refunds, payouts, reports and shipping. Business checks remain enforced. The courier webhook uses its own token. The ADMIN role grants no server shell or Neon console privileges.

Use `Authorization: Bearer <accessToken>` on protected requests. The old cookie and X-Ayudravya header are no longer needed. POST bodies use JSON. The access JWT lasts up to 15 minutes. Neon stores a digest of the single-use refresh token and checks revocation for each authenticated request.

- **POST /api/auth/refresh** accepts `{"refreshToken":"<current refresh token>"}` without an access token. Save both replacement tokens. The prior pair stops working immediately. The seven-day refresh window starts at login. After that, sign in again.
- **POST /api/auth/logout** uses the current Bearer token and an empty JSON object to revoke that login. Also clear Swagger authorization. Clearing the Swagger dialog alone does not revoke the tokens.
- **POST /api/login** and **POST /api/logout** remain aliases. **GET /api/session** accepts an optional Bearer token. The Shadowfax webhook uses only its dedicated Authorization value.

### Existing HTTPS reverse proxy

If your server already has a proxy, skip the bundled Caddy deployment. Use Node 24 and run npm ci, npm run build, npm run db and npm run admin:create from an interactive server terminal. Set DATABASE_URL, NODE_ENV=production, APP_ORIGIN=https://YOUR_DOMAIN and PORT=4317 in the server environment. Run npm start under a process supervisor. Restrict access to the internal port to the proxy. Set TRUST_PROXY_HOPS=1 only with a single trusted proxy that overwrites client forwarding headers. Use HTTPS for all public traffic.

## Order workflow

- Create physical items via POST /api/products. Add packaging first if needed. Combo components use physical SKUs. Packaging rules have a SKU, qty and basis of parcel or unit.
- Save the draft via POST /api/orders and copy its returned ID. Read GET /api/orders/{id} after each action for saved totals, required stock, shortages and payment state.
- Under /api/orders/{id}, use POST confirm to reserve stock. Verify actual receipt evidence, then POST payment with action verify and the receipt ref. Use action choice with confirmed true to switch to full COD or prepaid when appropriate.
- POST service checks the route. For a ₹2,499 order with ₹500 verified, POST book with weight in kg and expected 199900. Download or reprint the GET label PDF after verification. For uncertain attempts look up the original AWB and POST sync. Clear an unbooked attempt only with confirmation and a support reference from Shadowfax.
- For extra payments, stop dispatch and request a corrected courier amount. Verify the payment and sync before proceeding. On return, POST inspect only after physical inspection. Resolve any advance with an explicit refund decision.
- Delivery records a sale. After checking evidence, POST payment with action collect. Reconcile confirmed collections with POST /api/payouts.

## Reports and reconciliation

GET /api/reports accepts inclusive from and to dates in India time. Current balances are independent of that period. GET /api/inventory, /api/movements, /api/orders, /api/payments and /api/sales support filters. GET /api/export/{type} returns the corresponding Excel workbook. The payment export includes bank reconciliation.

Import UTF-8 CSV with one batch per file and amounts in rupees. Retain all identifiers as text. For example,

```csv
awb,order,gross,fee
SF000001,AY-101,1999.00,49.00
```

A batch is allocated only when all lines match confirmed collections and the net amount matches the bank credit. Correct flagged batches using the same payout reference.

An optional account adapter may supply an authenticated HTTPS JSON array at SETTLEMENT_URL with a separate bearer SETTLEMENT_TOKEN. This is an application input format. Confirm support and map the account data before enabling it. The worker polls every 15 minutes with backoff. A missing, unconfirmed or unrelated bank line keeps the batch in review. Only use a trusted adapter that verifies bank credits independently.

```json
[{
  "ref":"PAYOUT-01", "date":"2026-12-16",
  "lines":[{"awb":"SF000001","order":"AY-101","gross":"1999.00","fee":"49.00"}],
  "bank":{"reference":"UTR-01","payoutReference":"PAYOUT-01","amount":"1950.00","date":"2026-12-16","confirmed":true}
}]
```

## Shadowfax staging and launch

No credentials are bundled. Keep secrets on the server. Add settings from [shadowfax.env.example](shadowfax.env.example) to the server .env and restart Node. Keep the database settings intact. Use separate staging and live databases. Never send real customer data to staging.

- The default staging host is https://dale.staging.shadowfax.in. Set the API token without the Token prefix, client ID, warehouse JSON and service tier. Use the account's exact warehouse details. The default tier is Regular. For additional official label storage domains, specify exact comma-separated hostnames in SFX_LABEL_HOSTS.
- Register https://YOUR_DOMAIN/api/v1/webhooks/shadowfax in Shadowfax 360 using default forward payloads. Set Authorization to the exact dedicated SFX_WEBHOOK_TOKEN value. Keep the outbound API token separate.
- Check staging with full COD, prepaid, ₹500 and ₹499.50 advances, serviceability, labels, duplicate and incorrect COD responses. Test missed pickup via tracking, duplicate delivery, late transit, unauthorized callbacks, physical return and refund review. Check the webhook client ID, order ID, AWB and FWD leg. Set SFX_PER_MINUTE within account limits. Default tracking interval is 15 minutes. Use GET /api/orders to read the latest status.
- After validation, use the live account host without the API path, the live credentials, SFX_LIVE=yes and SFX_STAGING_VERIFIED=yes. Enable SFX_SPLIT_VERIFIED=yes only after confirming reduced COD with this account. Until then split dispatch remains blocked.
- Consult the official [order](https://developer.shadowfax.in/docs/forward-logistics/orders), [serviceability](https://developer.shadowfax.in/docs/reference/serviceability), [label](https://developer.shadowfax.in/docs/forward-logistics/label-and-pod), [callback](https://developer.shadowfax.in/docs/forward-logistics/callbacks) and [tracking](https://developer.shadowfax.in/docs/forward-logistics/tracking) guides.

## Verification

Use a dedicated Neon test branch for npm test and npm run test:swagger. Each command uses a fresh random schema in the configured database and removes it after the run. Use an environment with Chrome for the Swagger test. The test runner uses an ephemeral HTTP listener for simulation. Courier and payout responses are simulated. Never use a real customer order for integration tests.
