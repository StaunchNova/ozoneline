# Ozoneline API — RateHawk Phase 3A

The website remains static HTML, CSS, and vanilla JavaScript. This folder contains the separate Node.js/Express backend. Phase 3A adds a sandbox-only RateHawk static-data client, PostgreSQL schema, and protected administrative operations. It does not implement live hotel search or booking.

## Requirements

- Node.js 22.15 or newer (the region dump reader uses Node's Zstandard decompressor)
- npm
- PostgreSQL 14 or newer for database operations

## Run locally in Windows PowerShell

From the project root:

```powershell
cd .\server
Copy-Item .env.example .env
npm ci
```

Set these values in `server/.env`:

- `RATEHAWK_KEY_ID` and `RATEHAWK_API_KEY`: sandbox credentials only.
- `DATABASE_URL`: PostgreSQL connection string. No database connection was configured when Phase 3A was prepared.
- `ADMIN_API_TOKEN`: a long random secret. Keep it private and do not send it in chat or commit it.

Then apply the schema and start the API:

```powershell
npm run db:migrate
npm run dev
```

Health check:

```powershell
Invoke-RestMethod "http://localhost:3000/api/health"
```

The current HTTPS-only RateHawk sandbox base URL is fixed in backend configuration. Credentials are read from `.env` and never sent to the browser. `.env`, `node_modules`, and generated sandbox data are Git-ignored.

## Protected administrative API

Every `/api/admin/*` route requires `Authorization: Bearer <ADMIN_API_TOKEN>`. No admin route is public, and RateHawk upstream URLs cannot be supplied by a caller.

```powershell
$headers = @{ Authorization = "Bearer $env:ADMIN_API_TOKEN" }
Invoke-RestMethod "http://localhost:3000/api/admin/status" -Headers $headers
Invoke-RestMethod "http://localhost:3000/api/admin/inventory/preview" -Method Post -Headers $headers
Invoke-RestMethod "http://localhost:3000/api/admin/reference/sync" -Method Post -Headers $headers
```

`POST /api/admin/inventory/import` starts a bounded, explicit import. It requires up to five country names returned by RateHawk and `maxHotels` from 1 to 1,000; content requests are batched at no more than 100 hotel IDs. The five-country limit per run keeps ID discovery within RateHawk's request limits; it does not restrict which countries can be imported across separate controlled runs. The endpoint does not accept an unrestricted global import. For example:

```powershell
$body = @{ countries = @("United Arab Emirates"); maxHotels = 100; language = "en" } | ConvertTo-Json
Invoke-RestMethod "http://localhost:3000/api/admin/inventory/import" -Method Post -Headers $headers -ContentType "application/json" -Body $body
```

The Phase 3A import path stages records first and publishes through a transaction. Upserts use `(environment, hid)`. Existing rows are not replaced if an import fails. A completed uncapped country snapshot can soft-delete previously imported rows from that same country scope when those IDs no longer appear; partial imports do not infer deletions. Import errors are recorded in `ratehawk_sync_logs`.

Other protected routes:

- `GET /api/admin/sync-errors` — recent failed or partial syncs.
- `POST /api/admin/inventory/preview` — retrieves filter options, counts IDs in the five priority markets where sandbox allows, and queries global IDs without downloading hotel content.
- `POST /api/admin/reference/sync` — fetches the dictionaries, filter values, and region archive and upserts them in one transaction.

## Database

Schema migration: `src/database/migrations/001_hotel_static_data.sql`. It creates `hotels`, `hotel_regions`, `hotel_countries`, `hotel_room_groups`, `hotel_images`, `hotel_amenities`, `hotel_static_dictionaries`, `ratehawk_sync_logs`, and `hotel_import_staging`. Raw RateHawk content is retained as JSONB where appropriate. Sandbox and production rows have separate environment keys; this Phase 3A service is pinned to `sandbox`.

The database migration is idempotent (`CREATE TABLE/INDEX IF NOT EXISTS`). Run it with `npm run db:migrate` after configuring a real `DATABASE_URL`. No production data source is configured in this project.

## Sandbox discovery

Reproduce the discovery request and save the current reference responses and report:

```powershell
node .\src\scripts\phase3a-discovery.js
```

The script makes only static/reference and hotel-ID discovery calls. It does not call `hotel_content_by_ids`, download the hotel inventory dump, or import hotels. Saved reference data is in `data/sandbox/`; the discovery report is `reports/PHASE-3A-DISCOVERY.md`. `data/` is Git-ignored because sandbox material must not be promoted to production.

## Frontend communication

The website should call Ozoneline API routes over HTTPS when a user-facing hotel feature is approved. The admin API must remain server-side and authenticated; never place RateHawk credentials or the admin token in browser JavaScript. Content API methods are scheduled offline synchronization methods and must not run during live search or hotel-list display.

## Structure

```text
server/
  src/
    config/       Environment and RateHawk configuration
    controllers/  Health, RateHawk, and admin handlers
    database/     PostgreSQL pool and SQL migrations
    middleware/   Admin authentication and error handling
    routes/       Public health/overview and protected admin routes
    scripts/      Read-only inventory discovery report generator
    services/     Fixed RateHawk client and static-data sync logic
  data/           Git-ignored sandbox reference captures
  reports/        Inventory discovery report
```
