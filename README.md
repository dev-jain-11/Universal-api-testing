# UATP – Universal API Testing Platform (V1)

UATP sends **the same API request to two base URLs at the same time** and reports exactly how the responses differ. It is built for API migration testing (for example, an old K8s deployment against a new KJS deployment), but works with any two environments.

```
GET /v1/customer/details  ──►  https://api-dev.rapimoney.com/k8s/v1/customer/details   (Environment A)
                          ──►  https://api-dev.rapimoney.com/kjs/v1/customer/details   (Environment B)

data.customer.status   A: "ACTIVE"   B: "INACTIVE"   → MISMATCH
```

## Features

- **Environments.** You set the name, base URL, default and auth headers, and variables for A and B in the UI. Secret header values can be written but are never read back.
- **Manual testing.** Choose a method, path, headers, query parameters and a JSON body. The results show both responses side by side.
- **cURL import.** Paste a `curl …` command into the path field, or use **Import cURL**, on the Manual page or in the request editor. The method, path, query, headers and body are filled in automatically. Supported formats: bash/zsh copies (Chrome, Firefox, Postman, Insomnia), Windows cmd copies, `$'…'` quoting, `-u`, `-G`, `--json`, `--data-urlencode` and cookies. The cURL host is ignored, and a base path that matches an environment (e.g. `/k8s`) is removed. Multipart (`-F`), file uploads and `HEAD` are rejected with a clear message.
- **Postman Collection v2.1 import.** UATP reads folders, auth (bearer, basic, API key, inherit, noauth), variables at the collection, folder, request and path (`:id`) levels, and raw, urlencoded and GraphQL bodies. Nothing runs until you select requests. You can **edit any imported request** (name, method, path, query, headers, body, variables) before running it. Edited requests are marked and can be reset to the imported version.
- **Parallel execution.** Request pairs run concurrently up to a configurable limit (default 5). A and B in each pair are sent at the same moment. If one API fails, the others still run.
- **Comparison engine.** It compares status codes, selected headers, missing and extra fields, type mismatches, null versus missing, and array length and order. Each difference has its exact JSON path. You can ignore paths with `*`, `[*]` and `**` patterns.
- **Outcomes.** Each API gets one of `MATCH`, `MISMATCH`, `REQUEST_FAILED` or `TIMEOUT`. Response time is shown separately and never makes an API a mismatch.
- **Dashboard.** It shows a summary, filters, per-API status codes and timings, a side-by-side JSON view with differing lines highlighted, a table of field differences, metadata and errors.
- **Reports.** You can download JSON and self-contained HTML reports. Values are masked, and reports contain no response bodies or credentials.

## Quick start

Requirements: **Node.js 24+** and npm 10+.

```bash
npm install
cp .env.example .env        # then edit ALLOWED_HOSTS and the default environments
npm run dev                 # API on http://127.0.0.1:3000, UI on http://127.0.0.1:5173
```

Open **http://127.0.0.1:5173**.

### Try it without real APIs (local mock servers)

The repo includes two mock APIs. They return deliberately different responses (status, type, array, missing and null fields), plus a slow endpoint and a removed endpoint.

```bash
# in .env
ALLOWED_HOSTS=127.0.0.1,localhost
ALLOW_PRIVATE_NETWORK=true
DEFAULT_ENV_A_URL=http://127.0.0.1:4001/k8s
DEFAULT_ENV_B_URL=http://127.0.0.1:4002/kjs
DEFAULT_TIMEOUT_MS=2000

npm run mock     # terminal 1
npm run dev      # terminal 2
```

Then import `examples/sample-collection.postman_collection.json` on the **Postman collection** tab.

> Settings saved in the UI go to `data/settings.json` and take precedence over the `DEFAULT_ENV_*` values. Delete that file to reset.

### Production-style run

```bash
npm run build    # builds the React UI into apps/web/dist
npm start        # Fastify serves the API and the UI on http://127.0.0.1:3000
```

The API runs TypeScript directly with Node 24's built-in type stripping, so the backend has no compile step. `npm run typecheck` does the full strict type check.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | API (watch mode) and Vite dev server |
| `npm run build` | Production UI build |
| `npm start` | Serve the API and the built UI |
| `npm run mock` | Start the two local mock APIs |
| `npm test` | Run all unit and integration tests (Vitest) |
| `npm run typecheck` | Strict TypeScript check of the backend, packages, tests and web |
| `npm run verify` | Typecheck, test and build |

## Configuration (`.env`)

| Variable | Default | Description |
| --- | --- | --- |
| `HOST` / `PORT` | `127.0.0.1` / `3000` | API bind address. It binds to localhost by default. |
| `ALLOWED_HOSTS` | *(empty)* | Comma-separated hostnames UATP may call (`*.example.com` is supported). **If empty, every request is blocked.** |
| `ALLOW_PRIVATE_NETWORK` | `false` | Allows destinations in 10/8, 172.16/12, 192.168/16, 127/8, CGNAT and ULA. Turn it on for VPN-only dev APIs or the mocks. |
| `TRUSTED_UI_HOSTS` | *(empty)* | Extra hostnames the UI may be served under. `localhost` and `127.0.0.1` are always trusted. |
| `MAX_RESPONSE_BYTES` | `5242880` | Per-response size cap, also applied after decompression. |
| `MAX_COLLECTION_BYTES` | `10485760` | Maximum size of an uploaded collection. |
| `MAX_STORED_EXECUTIONS` | `25` | Number of recent executions kept in memory. |
| `DEFAULT_ENV_{A,B}_{NAME,URL}` | example URLs | Initial environments, used until you save settings in the UI. |
| `DEFAULT_CONCURRENCY` / `DEFAULT_TIMEOUT_MS` | `5` / `30000` | Initial execution settings. |
| `LOG_LEVEL` | `info` | Pino log level. |
| `DATA_DIR` | `./data` | Where `settings.json` and `database-connections.json` are stored (file mode 0600). |
| `DB_CREDENTIALS_KEY` | *(empty)* | 32 random bytes, base64 or hex (`openssl rand -base64 32`), used to encrypt saved database passwords with AES-256-GCM. **If it is empty, connections can be tested but not saved.** If you lose or change it, saved connections must be re-created. |
| `DB_ALLOWED_HOSTS` | *(empty)* | Comma-separated database hostnames UATP may connect to (`*.example.com` is supported). **If empty, every database connection is blocked.** |
| `DB_ALLOW_PRIVATE_NETWORK` | `false` | Allows databases in private ranges. It is separate from `ALLOW_PRIVATE_NETWORK` because most databases are on private networks. |
| `DB_CONNECT_TIMEOUT_MS` / `DB_QUERY_TIMEOUT_MS` | `10000` / `5000` | Connection-test timeouts. A hard overall deadline is enforced as well. |
| `DB_MAX_CONCURRENT_TESTS` | `3` | Maximum simultaneous connection tests. Extra tests get `429`. |
| `MAX_DATABASE_CONNECTIONS` | `50` | Maximum number of saved connection configurations. |

## How requests are built

1. **Base URL.** It always comes from the server-side environment config. Collection hosts (`{{baseUrl}}`, literal hosts) are discarded, and UATP warns about any literal host it discards.
2. **Path and query.** These are the same for A and B. The endpoint must be a relative path. Absolute URLs, `..`, encoded traversal and backslashes are rejected, and the final URL must stay under the base URL's origin and path prefix.
3. **Variables.** Placeholders `{{name}}` are resolved in this order, lowest precedence first: dynamic variables (`$guid`, `$timestamp`, `$isoTimestamp`, `$randomInt`, generated once per pair so A and B get the same values), then request/collection variables, then run variables, then **environment variables**. If a variable is still unresolved, that API fails with `UNRESOLVED_VARIABLES` and nothing is sent.
4. **Headers.** Request headers apply first. **Environment headers override headers with the same name**, so each environment can use its own auth token while everything else stays identical.

## Comparison rules

| Kind | Meaning |
| --- | --- |
| `VALUE_MISMATCH` | Same type, different value |
| `TYPE_MISMATCH` | Different JSON types (e.g. `50000` vs `"50000"`, object vs array) |
| `MISSING_FIELD` | Present in A (baseline), missing in B |
| `ADDITIONAL_FIELD` | Missing in A, present in B |
| `NULL_VS_MISSING` | `null` on one side, absent on the other |
| `ARRAY_LENGTH_MISMATCH` | Arrays of different length. Elements are still compared index by index (order matters). |

The status code is always compared. Headers are compared only if they are listed in *Compared response headers* (default `content-type`). Non-JSON bodies are compared as text.

**Ignored paths** are only for dynamic values. Business fields are never ignored automatically. Supported patterns:

```
meta.requestId          exact path
items[*].updatedAt      any array index
data.*.createdAt        any single key
**.timestamp            at any depth
["x-trace.id"]          keys with special characters
```

Outcome precedence: if either side timed out the result is `TIMEOUT`. Otherwise, if either side failed (network error, blocked, invalid URL, too large, unresolved variables) it is `REQUEST_FAILED`. Otherwise it is `MISMATCH` when there is at least one difference, and `MATCH` when there are none.

## Safety model

UATP is meant to be pointed at financial and lending APIs, so it is conservative by default.

- **Write protection.** `GET` runs freely. `POST`, `PUT`, `PATCH` and `DELETE` need either explicit approval for that run or a write-allowlist entry (`POST /v1/customer/search`, with `*` and `**` supported). Paths containing *loan, kyc, consent, payment, mandate, disburs, payout, repay, transfer, esign, nach, settlement, refund, withdraw* or *collect* **always** need explicit approval, and the allowlist cannot override this. The policy is checked again on the server after variables are resolved.
- **No retries.** Each request is sent at most once per environment.
- **SSRF protection:**
  - Hosts must match `ALLOWED_HOSTS`.
  - Every DNS answer is checked at connect time, which defeats DNS rebinding.
  - Private ranges are blocked unless explicitly allowed.
  - Cloud metadata endpoints (169.254.0.0/16, `fd00:ec2::254`, `100.100.100.200`, `metadata.google.internal`, …) are **always** blocked.
  - Credentials in URLs are rejected.
  - Redirects are off by default. When enabled, they are followed only for GET, only within the same environment base URL, and each hop is checked again.
- **Limits.** Overall per-request timeout, response size cap and decompression cap.
- **Masking.** Comparison runs on the raw responses. Everything that is stored, sent to the UI, logged or written to a report is masked first:
  - Tokens, passwords, cookies and OTPs are fully masked.
  - PAN, Aadhaar, mobile numbers, email, account numbers and DOB are partially masked.
  - JWTs and bearer tokens are masked wherever they appear in text.
- **Secrets.** Secret environment headers are write-only through the API. The Pino logger redacts auth headers and never logs request headers or bodies.
- **Database credentials (Data Sources):**
  - Passwords are encrypted with AES-256-GCM before they are written to disk. The connection id is bound as associated data, so a ciphertext cannot be moved to another record.
  - The key exists only in `DB_CREDENTIALS_KEY`.
  - No API returns a password or its ciphertext.
  - Raw PostgreSQL and socket errors are mapped to a fixed set of messages, and only error *codes* are logged.
- **Database connections.**
  - Hosts must match `DB_ALLOWED_HOSTS`.
  - DNS is resolved once and every address is checked. UATP then connects to the checked IP (which defeats DNS rebinding) and verifies TLS against the original hostname in `verify-full` mode.
  - Each test opens one short-lived connection, runs `SELECT current_setting('server_version')`, and always closes it. Timeouts apply, concurrency is capped, no pools are kept, and nothing stays idle.
  - Deleting a configuration ends any test still in flight for it.
- **SSH jumpbox (bastion), optional, password login.**
  - When it is enabled, UATP opens an SSH tunnel for each test and closes it afterwards. The jumpbox resolves and reaches the database, so the database host may be private.
  - The jumpbox host must match `DB_ALLOWED_HOSTS` (and needs `DB_ALLOW_PRIVATE_NETWORK=true` if it has a private IP).
  - The database host must also match `DB_ALLOWED_HOSTS`. Metadata and reserved addresses are always refused.
  - The jumpbox password is encrypted like the database password.
  - The jumpbox host key (`SHA256:…`) is pinned on the first successful connection; if it later changes, connections are refused as a possible man-in-the-middle.
  - Keyboard-interactive password prompts are supported.
- **Local UI hardening.** The API binds to `127.0.0.1`, checks the `Host` header (protecting against DNS rebinding), accepts only JSON (which blocks cross-site form posts) and sends `nosniff`, `DENY` framing and `no-referrer` headers.

> ⚠ `data/settings.json` stores secret header values in plain text with owner-only permissions (0600). Do not commit it; it is already in `.gitignore`. There is no user authentication in V1, so do not expose the server beyond localhost.

## Architecture

```
apps/
  api/src/
    config/env.ts               Zod-validated environment
    modules/
      environments/             settings store (persisted, secrets write-only) + routes
      database-connections/     Data Sources: PostgreSQL tester, encrypted connection store, routes
      collections/              Postman parse endpoint (never executes)
      requests/                 manual compare (synchronous)
      executions/               orchestration service, request preparation, in-memory store
      reports/                  JSON / HTML download endpoints
    app.ts  server.ts  http.ts
  web/src/
    pages/ components/          React UI (presentation only)
    services/ hooks/ types/     API client, form ↔ model mapping, view helpers
packages/
  core/                         shared types (browser-safe `@uatp/core/types`) + Zod schemas
  security/                     SSRF guard, masking, write-request policy, AES-256-GCM secret box
  collection-parser/            Postman v2.1 parser, variable resolution
  request-engine/               URL builder, Undici executor, concurrency pool
  comparison-engine/            JSON diff, path patterns, response comparison
  report-engine/                JSON + HTML reports
scripts/mock-servers.ts         local demo APIs
examples/                       sample Postman collection
tests/unit, tests/integration   Vitest suites (local mock HTTP servers, no external calls)
```

Route handlers only validate input and delegate. The business logic lives in the packages and services, which can be tested on their own. V1 deliberately has no database, queue or cache: executions live in memory, and settings are kept in a single JSON file.

## API reference

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Health check |
| `GET` / `PUT` | `/api/settings` | Read or update environments and settings (secrets withheld) |
| `POST` | `/api/collections/parse` | Parse a Postman v2.1 collection (body is the collection JSON) |
| `POST` | `/api/requests/compare` | Compare one manual request and wait for the result |
| `POST` | `/api/executions/preflight` | List write requests that would be blocked |
| `POST` | `/api/executions` | Start a run (`202`). Returns `422` with `issues` if writes are not approved. |
| `GET` | `/api/executions` · `/api/executions/:id` | List runs, or poll one run |
| `GET` | `/api/executions/:id/report.json` · `report.html` | Download a report |
| `POST` | `/api/database-connections/test` | Test unsaved PostgreSQL details. Returns `{ success, serverVersion, durationMs, message, errorCode, testedAt, sshHostKeyFingerprint }`. Optional `sshTunnel: { host, port, username, password }`. Returns `403` if the host is not allowed and `429` if too many tests are running. |
| `POST` | `/api/database-connections` | Validate, test and save (`201`, `{ connection, test }`). Returns `409` for a duplicate name and `503` without `DB_CREDENTIALS_KEY`. |
| `GET` | `/api/database-connections` · `/api/database-connections/:id` | List saved connections, or get one (never includes the password) |
| `POST` | `/api/database-connections/:id/test` | Test a saved connection again and update its status |
| `DELETE` | `/api/database-connections/:id` | Delete a saved connection (`204`) |

## Known V1 limitations

- Pre-request and test scripts, multipart/form-data and file bodies, and OAuth2, Digest, AWS and NTLM auth are not supported. Requests that depend on them are skipped or flagged at import, with warnings.
- Arrays are compared strictly by order. There is no order-insensitive matching yet.
- Executions are held in memory and are lost when the server restarts. Download reports to keep them.
- Out of scope by design: load testing, benchmarking, monitoring, scheduling and AI analysis.
