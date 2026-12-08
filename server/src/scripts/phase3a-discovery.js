const fs = require('node:fs/promises');
const path = require('node:path');
const dotenv = require('dotenv');
const { fetchReferenceData, discoverInventory } = require('../services/hotel-static.service');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

async function main() {
  const [reference, inventory] = await Promise.all([fetchReferenceData(), discoverInventory()]);
  const dataDir = path.resolve(__dirname, '../../data/sandbox');
  const reportDir = path.resolve(__dirname, '../../reports');
  await fs.mkdir(dataDir, { recursive: true });
  await fs.mkdir(reportDir, { recursive: true });
  const countries = reference.filterValues.country || [];
  const countryFilters = countries.map(({ value, desc }) => ({ value, desc }));
  await fs.writeFile(path.join(dataDir, 'country-filters.json'), `${JSON.stringify(countryFilters, null, 2)}\n`, 'utf8');
  await fs.writeFile(path.join(dataDir, 'reference-dictionaries.json'), `${JSON.stringify({
    language: reference.filterValues.language || [],
    kind: reference.filterValues.kind || [],
    star_rating: reference.filterValues.star_rating || [],
    filters: reference.filterValues,
    hotelStaticData: reference.staticData,
    capturedAt: new Date().toISOString(),
  }, null, 2)}\n`, 'utf8');
  await fs.writeFile(path.join(dataDir, 'regions.jsonl'), `${reference.regions.map((region) => JSON.stringify(region)).join('\n')}\n`, 'utf8');

  const lines = [
    '# Ozoneline RateHawk Phase 3A — Inventory Discovery',
    '',
    `Captured: ${new Date().toISOString()} (local sandbox inspection)`,
    '',
    '## Successful sandbox requests',
    '',
    '- `GET /api/b2b/v3/hotel/static/` — returned hotel and room reference dictionaries.',
    '- `GET /api/content/v1/filter_values` — returned filter values.',
    '- `GET /api/b2b/v3/hotel/region/dump/` plus its signed archive URL — downloaded and decompressed region data.',
    '- `POST /api/content/v1/hotel_ids_by_filter/` — queried each priority market and a no-country global scope.',
    '- No `hotel_content_by_ids` calls, hotel dump downloads, or hotel imports were made.',
    '',
    '## Priority-market results',
    '',
    '| Market | Filter available | Filter value | Hotel IDs returned |',
    '|---|---:|---:|---:|',
    ...inventory.priorityMarkets.map((row) => `| ${row.market} | ${row.availableInSandbox ? 'Yes' : 'No'} | ${row.countryFilterValue ?? '—'} | ${row.hotelCount ?? '—'} |`),
    '',
    'The filter values are read from RateHawk at runtime; they are not hardcoded in the backend.',
    '',
    '## Global ID discovery',
    '',
    `- Hotel IDs returned without a country restriction: **${inventory.globalInventory.numericHidCount} numeric hids**.`,
    `- Current count-based ingestion estimate: **${inventory.globalInventory.numericHidCount} hotel records in sandbox**. Storage bytes cannot be estimated reliably until a deliberately scoped content import is measured.`,
    `- Legacy ID count in the same response: **${inventory.globalInventory.legacyIdCount}**; this is an alternate ID format, not an additional hotel count.`,
    '- This is sandbox scope only and is not a production inventory estimate.',
    '- The request only retrieved identifiers. It did not fetch hotel content.',
    '',
    '## Reference data',
    '',
    `- Country filter values: **${countries.length}**; full values are in [country-filters.json](../data/sandbox/country-filters.json).`,
    `- Filter languages returned in sandbox: **${(reference.filterValues.language || []).map((x) => x.desc || x.value).join(', ') || 'none'}**.`,
    `- Hotel categories: **${(reference.filterValues.kind || []).length}**; star-rating values: **${(reference.filterValues.star_rating || []).join(', ')}**.`,
    `- Hotel static dictionary groups: **${Object.keys(reference.staticData).join(', ')}**.`,
    `- Regions decompressed and parsed: **${reference.regions.length}**. Region dump timestamp: ${reference.regionLastUpdate || 'not provided'}.`,
    '- Captured reference responses are kept under `data/sandbox/`, which is Git-ignored and must remain separate from production data.',
    '',
    '## Sandbox and database limitations',
    '',
    '- RateHawk documents sandbox hotel-ID filters as limited to country values 59, 189, and 201. This explains why some priority markets have filter values but returned zero IDs; it does not establish that production has no hotels in those countries.',
    '- Sandbox region dump contains only a tiny subset of regions and must not be mixed with production data.',
    '- This project did not have `DATABASE_URL` or a PostgreSQL connection configured. The migration was prepared, but not applied and no database rows were written.',
    '- The global count (745) is a sandbox result, not a global production size estimate. Do not use it to size production storage.',
    '',
    '## Recommended Phase 3B gate',
    '',
    'Configure a PostgreSQL database and a long random `ADMIN_API_TOKEN`, apply the migration, then run a small, explicitly scoped import (for example, a few hundred hotels in a sandbox-supported market). Review staging, upsert behavior, error logs, and full-scope soft deletion before any larger import. Obtain production credentials and production approval separately; do not transfer sandbox content into production.',
    '',
  ];
  const reportPath = path.join(reportDir, 'PHASE-3A-DISCOVERY.md');
  await fs.writeFile(reportPath, `${lines.join('\n')}\n`, 'utf8');
  console.log(JSON.stringify({ reportPath, sandboxHotelIds: inventory.globalInventory.numericHidCount,
    regionCount: reference.regions.length, countryFilterCount: countries.length,
    priorityMarkets: inventory.priorityMarkets.map(({ market, availableInSandbox, countryFilterValue, hotelCount }) => ({ market, availableInSandbox, countryFilterValue, hotelCount })),
    databaseConfigured: Boolean(process.env.DATABASE_URL), savedDirectory: dataDir }, null, 2));
}

main().catch((error) => {
  console.error(JSON.stringify({ code: error.code || 'DISCOVERY_FAILED', message: error.message }));
  process.exitCode = 1;
});
