# Ozoneline RateHawk Phase 3A — Inventory Discovery

Captured: 2026-12-04T16:05:12.099Z (local sandbox inspection)

## Successful sandbox requests

- `GET /api/b2b/v3/hotel/static/` — returned hotel and room reference dictionaries.
- `GET /api/content/v1/filter_values` — returned filter values.
- `GET /api/b2b/v3/hotel/region/dump/` plus its signed archive URL — downloaded and decompressed region data.
- `POST /api/content/v1/hotel_ids_by_filter/` — queried each priority market and a no-country global scope.
- No `hotel_content_by_ids` calls, hotel dump downloads, or hotel imports were made.

## Priority-market results

| Market | Filter available | Filter value | Hotel IDs returned |
|---|---:|---:|---:|
| Nigeria | Yes | 136 | 0 |
| United Kingdom | Yes | 190 | 0 |
| United States | Yes | 201 | 248 |
| Canada | Yes | 31 | 0 |
| United Arab Emirates | Yes | 189 | 247 |

The filter values are read from RateHawk at runtime; they are not hardcoded in the backend.

## Global ID discovery

- Hotel IDs returned without a country restriction: **745 numeric hids**.
- Current count-based ingestion estimate: **745 hotel records in sandbox**. Storage bytes cannot be estimated reliably until a deliberately scoped content import is measured.
- Legacy ID count in the same response: **745**; this is an alternate ID format, not an additional hotel count.
- This is sandbox scope only and is not a production inventory estimate.
- The request only retrieved identifiers. It did not fetch hotel content.

## Reference data

- Country filter values: **235**; full values are in [country-filters.json](../data/sandbox/country-filters.json).
- Filter languages returned in sandbox: **English**.
- Hotel categories: **17**; star-rating values: **0, 1, 2, 3, 4, 5**.
- Hotel static dictionary groups: **beddings, meals, room_amenities, taxes, serp_filters, socket_types, amenity_translations**.
- Regions decompressed and parsed: **4**. Region dump timestamp: 2024-08-30T20:00:00Z.
- Captured reference responses are kept under `data/sandbox/`, which is Git-ignored and must remain separate from production data.

## Sandbox and database limitations

- RateHawk documents sandbox hotel-ID filters as limited to country values 59, 189, and 201. This explains why some priority markets have filter values but returned zero IDs; it does not establish that production has no hotels in those countries.
- Sandbox region dump contains only a tiny subset of regions and must not be mixed with production data.
- This project did not have `DATABASE_URL` or a PostgreSQL connection configured. The migration was prepared, but not applied and no database rows were written.
- The global count (745) is a sandbox result, not a global production size estimate. Do not use it to size production storage.

## Recommended Phase 3B gate

Configure a PostgreSQL database and a long random `ADMIN_API_TOKEN`, apply the migration, then run a small, explicitly scoped import (for example, a few hundred hotels in a sandbox-supported market). Review staging, upsert behavior, error logs, and full-scope soft deletion before any larger import. Obtain production credentials and production approval separately; do not transfer sandbox content into production.

