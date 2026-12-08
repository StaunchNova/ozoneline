const crypto = require('node:crypto');
const { createZstdDecompress } = require('node:zlib');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { getPool } = require('../database/pool');
const { requestRateHawk } = require('./ratehawk-static.service');
const { RateHawkServiceError } = require('./ratehawk.service');
const env = require('../config/env');

const ENVIRONMENT = 'sandbox';
const PRIORITY_MARKETS = ['Nigeria', 'United Kingdom', 'United States', 'Canada', 'United Arab Emirates'];
const MAX_DUMP_BYTES = 50 * 1024 * 1024;

function assertOkData(payload, label) {
  if (!payload || !payload.data || typeof payload.data !== 'object') {
    throw new RateHawkServiceError('RATEHAWK_UNEXPECTED_RESPONSE', `RateHawk returned unexpected ${label} data.`, 502);
  }
  return payload.data;
}

function marketMatch(country, name) {
  const desc = String(country?.desc || '').trim().toLocaleLowerCase('en');
  const aliases = {
    'united states': ['united states', 'united states of america'],
  };
  return (aliases[name.toLocaleLowerCase('en')] || [name.toLocaleLowerCase('en')]).includes(desc);
}

function countryFilterNumber(value) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0) return null;
  return number;
}

function responseHids(data) {
  return Array.isArray(data?.hids) ? data.hids.filter((hid) => Number.isSafeInteger(hid) && hid > 0) : [];
}

async function fetchReferenceData() {
  const [staticResult, filtersResult, regionIndexResult] = await Promise.all([
    requestRateHawk('staticData'),
    requestRateHawk('filterValues'),
    requestRateHawk('regionsDump'),
  ]);
  const staticData = assertOkData(staticResult, 'static dictionary');
  const filterValues = assertOkData(filtersResult, 'filter values');
  const regionIndex = assertOkData(regionIndexResult, 'region dump');
  if (typeof regionIndex.url !== 'string' || !/^https:\/\//i.test(regionIndex.url)) {
    throw new RateHawkServiceError('RATEHAWK_UNEXPECTED_RESPONSE', 'RateHawk returned an invalid region-dump URL.', 502);
  }

  const archiveResponse = await fetch(regionIndex.url, { signal: AbortSignal.timeout(60_000), redirect: 'error' }).catch((error) => {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      throw new RateHawkServiceError('RATEHAWK_TIMEOUT', 'The region archive download timed out.', 504);
    }
    throw new RateHawkServiceError('RATEHAWK_NETWORK_ERROR', 'Could not download the RateHawk region archive.', 502);
  });
  if (!archiveResponse.ok || !archiveResponse.body) {
    try { await archiveResponse.body?.cancel(); } catch { /* Ignore cleanup failures. */ }
    throw new RateHawkServiceError('RATEHAWK_UPSTREAM_ERROR', 'RateHawk region archive download failed.', 502);
  }
  const length = Number(archiveResponse.headers.get('content-length'));
  if (Number.isFinite(length) && length > MAX_DUMP_BYTES) {
    try { await archiveResponse.body.cancel(); } catch { /* Ignore cleanup failures. */ }
    throw new RateHawkServiceError('RATEHAWK_DUMP_TOO_LARGE', 'The region archive exceeded the configured size limit.', 502);
  }

  const compressed = Buffer.from(await archiveResponse.arrayBuffer());
  if (compressed.byteLength > MAX_DUMP_BYTES) {
    throw new RateHawkServiceError('RATEHAWK_DUMP_TOO_LARGE', 'The region archive exceeded the configured size limit.', 502);
  }
  let text;
  try {
    const decompressed = await new Promise((resolve, reject) => {
      const chunks = [];
      const source = Readable.from([compressed]);
      const decoder = createZstdDecompress();
      decoder.on('data', (chunk) => chunks.push(chunk));
      decoder.on('error', reject);
      decoder.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      pipeline(source, decoder).catch(reject);
    });
    text = decompressed;
  } catch {
    throw new RateHawkServiceError('RATEHAWK_DUMP_INVALID', 'The RateHawk region archive could not be decompressed.', 502);
  }

  const regions = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const item = JSON.parse(line);
      if (Number.isSafeInteger(item.id)) regions.push(item);
    } catch {
      throw new RateHawkServiceError('RATEHAWK_DUMP_INVALID', 'The RateHawk region archive contains an unreadable record.', 502);
    }
  }
  if (!regions.length) throw new RateHawkServiceError('RATEHAWK_UNEXPECTED_RESPONSE', 'The region archive contained no valid regions.', 502);
  return { staticData, filterValues, regions, regionLastUpdate: regionIndex.last_update || null };
}

async function upsertReferenceData(reference) {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const run = await client.query(
      `INSERT INTO ratehawk_sync_logs(environment, operation, status, details)
       VALUES ($1, 'reference_data', 'running', $2::jsonb) RETURNING id`,
      [ENVIRONMENT, JSON.stringify({ regions: reference.regions.length })],
    );
    const runId = run.rows[0].id;

    await client.query('DELETE FROM hotel_countries WHERE environment = $1', [ENVIRONMENT]);
    await client.query(
      `DELETE FROM hotel_static_dictionaries WHERE environment=$1 AND
       (dictionary_key LIKE 'filter:%' OR dictionary_key LIKE 'hotel:%')`,
      [ENVIRONMENT],
    );
    const countries = Array.isArray(reference.filterValues.country) ? reference.filterValues.country : [];
    const countryCodes = new Map();
    for (const region of reference.regions) {
      const names = region.country_name;
      const englishName = names && typeof names === 'object' ? (names.en || names.EN) : null;
      if (englishName && region.country_code) countryCodes.set(String(englishName).toLocaleLowerCase('en'), region.country_code);
    }
    for (const country of countries) {
      if (country?.value === undefined || !country?.desc) continue;
      await client.query(
        `INSERT INTO hotel_countries(environment, country_filter_value, country_name, country_code, raw_data)
         VALUES ($1, $2, $3, $4, $5::jsonb)
         ON CONFLICT (environment, country_filter_value) DO UPDATE SET
           country_name = EXCLUDED.country_name, country_code = EXCLUDED.country_code,
           raw_data = EXCLUDED.raw_data, synced_at = now()`,
        [ENVIRONMENT, String(country.value), String(country.desc), countryCodes.get(String(country.desc).toLocaleLowerCase('en')) || null, JSON.stringify(country)],
      );
    }

    for (const [key, value] of Object.entries(reference.filterValues)) {
      await client.query(
        `INSERT INTO hotel_static_dictionaries(environment, dictionary_key, data)
         VALUES ($1, $2, $3::jsonb)
         ON CONFLICT (environment, dictionary_key) DO UPDATE SET data = EXCLUDED.data, synced_at = now()`,
        [ENVIRONMENT, `filter:${key}`, JSON.stringify(value)],
      );
    }
    for (const [key, value] of Object.entries(reference.staticData)) {
      await client.query(
        `INSERT INTO hotel_static_dictionaries(environment, dictionary_key, data)
         VALUES ($1, $2, $3::jsonb)
         ON CONFLICT (environment, dictionary_key) DO UPDATE SET data = EXCLUDED.data, synced_at = now()`,
        [ENVIRONMENT, `hotel:${key}`, JSON.stringify(value)],
      );
    }

    for (const region of reference.regions) {
      await client.query(
        `INSERT INTO hotel_regions(environment, id, name, country_name, country_code, region_type, center, hids, raw_data)
         VALUES ($1,$2,$3::jsonb,$4::jsonb,$5,$6,$7::jsonb,$8,$9::jsonb)
         ON CONFLICT (environment, id) DO UPDATE SET name=EXCLUDED.name, country_name=EXCLUDED.country_name,
           country_code=EXCLUDED.country_code, region_type=EXCLUDED.region_type, center=EXCLUDED.center,
           hids=EXCLUDED.hids, raw_data=EXCLUDED.raw_data, synced_at=now()`,
        [ENVIRONMENT, region.id, JSON.stringify(region.name || {}), JSON.stringify(region.country_name || {}), region.country_code || null,
          region.type || null, JSON.stringify(region.center || {}), Array.isArray(region.hids) ? region.hids.filter(Number.isSafeInteger) : [], JSON.stringify(region)],
      );
    }
    await client.query(
      `UPDATE ratehawk_sync_logs SET status='succeeded', finished_at=now(), items_seen=$2, items_written=$2,
       details=$3::jsonb WHERE id=$1`,
      [runId, reference.regions.length, JSON.stringify({
        regionLastUpdate: reference.regionLastUpdate,
        countryFilters: countries.length,
        dictionaryGroups: Object.keys(reference.staticData).length + Object.keys(reference.filterValues).length,
      })],
    );
    await client.query('COMMIT');
    return { syncId: runId, countryFilters: countries.length, regionCount: reference.regions.length };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function syncReferenceData() {
  const reference = await fetchReferenceData();
  const saved = await upsertReferenceData(reference);
  return { ...saved, regionLastUpdate: reference.regionLastUpdate, supportedLanguages: reference.filterValues.language || [],
    countries: reference.filterValues.country || [], hotelCategories: reference.filterValues.kind || [],
    starRatings: reference.filterValues.star_rating || [], filterNames: Object.keys(reference.filterValues),
    hotelDictionaries: Object.keys(reference.staticData) };
}

async function discoverInventory() {
  const filterPayload = await requestRateHawk('filterValues');
  const filterValues = assertOkData(filterPayload, 'filter values');
  const countryOptions = Array.isArray(filterValues.country) ? filterValues.country : [];
  const markets = [];
  for (const market of PRIORITY_MARKETS) {
    const match = countryOptions.find((item) => marketMatch(item, market));
    if (!match) {
      markets.push({ market, availableInSandbox: false, hotelCount: null, note: 'No matching country filter is listed in the sandbox.' });
      continue;
    }
    const value = countryFilterNumber(match.value);
    if (value === null) {
      markets.push({ market, availableInSandbox: true, hotelCount: null, note: 'Country filter value is not a numeric identifier.' });
      continue;
    }
    const result = assertOkData(await requestRateHawk('hotelIdsByFilter', { country: [value] }), `hotel IDs for ${market}`);
    const hids = responseHids(result);
    markets.push({ market, availableInSandbox: true, countryFilterValue: value, hotelCount: hids.length });
  }

  // This is a metadata/ID query only. It does not call hotel_content_by_ids or download a hotel dump.
  const globalData = assertOkData(await requestRateHawk('hotelIdsByFilter', {}), 'global hotel IDs');
  const globalHids = responseHids(globalData);
  const legacyCount = Array.isArray(globalData.ids) ? globalData.ids.length : null;
  const report = {
    environment: ENVIRONMENT,
    priorityMarkets: markets,
    availableCountryFilterCount: countryOptions.length,
    availableCountryFilters: countryOptions,
    globalInventory: {
      hotelCount: globalHids.length || legacyCount || 0,
      numericHidCount: globalHids.length,
      legacyIdCount: legacyCount,
      limitation: 'A global ID-discovery request only; no hotel content was fetched. Sandbox scope may be a subset of production.',
    },
  };
  if (env.databaseUrl) {
    try {
      await getPool().query(
        `INSERT INTO ratehawk_sync_logs(environment,operation,status,finished_at,items_seen,items_written,details)
         VALUES($1,'inventory_discovery','succeeded',now(),$2,$2,$3::jsonb)`,
        [ENVIRONMENT, report.globalInventory.hotelCount,
          JSON.stringify({ priorityMarkets: report.priorityMarkets, globalInventory: report.globalInventory })],
      );
    } catch {
      // Discovery remains useful if reporting works but the optional audit write fails.
      console.error('Could not persist inventory discovery summary.');
    }
  }
  return report;
}

async function getAdminStatus() {
  const pool = getPool();
  const result = await pool.query(
    `SELECT (SELECT count(*)::int FROM hotel_regions WHERE environment=$1) AS regions,
            (SELECT count(*)::int FROM hotel_countries WHERE environment=$1) AS countries,
            (SELECT count(*)::int FROM hotels WHERE environment=$1 AND NOT is_deleted) AS hotels,
            (SELECT count(*)::int FROM hotel_static_dictionaries WHERE environment=$1) AS dictionaries`,
    [ENVIRONMENT],
  );
  const logs = await pool.query(
    `SELECT id, operation, status, started_at, finished_at, items_seen, items_written, errors, details
     FROM ratehawk_sync_logs WHERE environment=$1 ORDER BY id DESC LIMIT 20`, [ENVIRONMENT],
  );
  return { environment: ENVIRONMENT, counts: result.rows[0], recentSyncs: logs.rows };
}

function buildHotelRecord(content) {
  const descriptions = Array.isArray(content.description_struct) ? content.description_struct : [];
  const facilities = Array.isArray(content.amenity_groups) ? content.amenity_groups : [];
  const images = Array.isArray(content.images_ext) ? content.images_ext : (Array.isArray(content.images) ? content.images.map((url) => ({ url })) : []);
  const policies = {
    metapolicy_struct: content.metapolicy_struct || null,
    metapolicy_extra_info: content.metapolicy_extra_info || null,
    check_in_time: content.check_in_time || null,
    check_in_time_end: content.check_in_time_end || null,
    check_out_time: content.check_out_time || null,
  };
  return { content, descriptions, facilities, images, policies };
}

async function startControlledImport({ countries, maxHotels, language = 'en' }) {
  if (!Array.isArray(countries) || !countries.length || countries.some((name) => typeof name !== 'string' || !name.trim())) {
    const error = new Error('Provide one or more country names returned by the RateHawk filter-values endpoint.');
    error.status = 400;
    error.code = 'INVALID_IMPORT_SCOPE';
    throw error;
  }
  if (countries.length > 5) {
    const error = new Error('A controlled import can include up to five countries per run.');
    error.status = 400;
    error.code = 'TOO_MANY_IMPORT_COUNTRIES';
    throw error;
  }
  if (!Number.isInteger(maxHotels) || maxHotels < 1 || maxHotels > 1000) {
    const error = new Error('maxHotels is required and must be between 1 and 1000.');
    error.status = 400;
    error.code = 'INVALID_IMPORT_LIMIT';
    throw error;
  }
  if (language !== 'en') {
    const error = new Error('The initial Phase 3A import supports English only.');
    error.status = 400;
    error.code = 'INVALID_IMPORT_LANGUAGE';
    throw error;
  }

  const pool = getPool();
  const countriesResponse = assertOkData(await requestRateHawk('filterValues'), 'filter values');
  const options = Array.isArray(countriesResponse.country) ? countriesResponse.country : [];
  const countryValues = countries.map((name) => {
    const match = options.find((item) => marketMatch(item, name));
    const value = match && countryFilterNumber(match.value);
    return value === null || value === undefined ? null : { value, name: match.desc };
  });
  const missing = countries.filter((_name, index) => countryValues[index] === null);
  if (missing.length) {
    const error = new Error(`These requested markets are not available as sandbox filters: ${missing.join(', ')}.`);
    error.status = 422;
    error.code = 'MARKET_NOT_IN_SANDBOX';
    throw error;
  }

  const idSets = await Promise.all(countryValues.map((item) => requestRateHawk('hotelIdsByFilter', { country: [item.value] })));
  const candidatePairs = new Map();
  idSets.forEach((result, index) => {
    for (const hid of responseHids(assertOkData(result, 'hotel ID list'))) {
      if (!candidatePairs.has(hid)) candidatePairs.set(hid, countryValues[index].value);
    }
  });
  const candidateHids = [...candidatePairs.keys()];
  const hids = candidateHids.slice(0, maxHotels);
  const logResult = await pool.query(
    `INSERT INTO ratehawk_sync_logs(environment, operation, status, details)
     VALUES ($1, 'controlled_hotel_import', 'running', $2::jsonb) RETURNING id`,
    [ENVIRONMENT, JSON.stringify({ countries, requestedLimit: maxHotels, selectedHids: hids.length, candidateHids: candidateHids.length })],
  );
  const runId = logResult.rows[0].id;
  let imported = 0;
  try {
    for (let offset = 0; offset < hids.length; offset += 100) {
      const batch = hids.slice(offset, offset + 100);
      const result = await requestRateHawk('hotelContentByIds', { hids: batch, language });
      const records = assertOkData(result, 'hotel content');
      if (!Array.isArray(records)) throw new Error('RateHawk returned an unexpected hotel content batch.');
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        for (const content of records) {
          if (!Number.isSafeInteger(content.hid)) continue;
          await client.query(
            `INSERT INTO hotel_import_staging(run_id, environment, hid, country_filter_value, content)
             VALUES ($1,$2,$3,$4,$5::jsonb)
             ON CONFLICT (run_id,hid) DO UPDATE SET country_filter_value=EXCLUDED.country_filter_value,content=EXCLUDED.content,staged_at=now()`,
            [runId, ENVIRONMENT, content.hid, String(candidatePairs.get(content.hid) || ''), JSON.stringify(content)],
          );
        }
        await client.query('COMMIT');
        imported += records.length;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally { client.release(); }
    }

    const publishClient = await pool.connect();
    try {
      await publishClient.query('BEGIN');
      const staged = await publishClient.query('SELECT hid, country_filter_value, content FROM hotel_import_staging WHERE run_id=$1 ORDER BY hid', [runId]);
      for (const row of staged.rows) {
        const c = row.content;
        const { descriptions, facilities, images, policies } = buildHotelRecord(c);
        const region = c.region && typeof c.region === 'object' ? c.region : {};
        const regionId = Number.isSafeInteger(region.id) ? region.id : null;
        if (regionId !== null) {
          await publishClient.query(
            `INSERT INTO hotel_regions(environment,id,name,country_code,region_type,raw_data)
             VALUES($1,$2,$3::jsonb,$4,$5,$6::jsonb)
             ON CONFLICT(environment,id) DO UPDATE SET name=EXCLUDED.name,country_code=COALESCE(EXCLUDED.country_code,hotel_regions.country_code),
              region_type=COALESCE(EXCLUDED.region_type,hotel_regions.region_type),raw_data=hotel_regions.raw_data,synced_at=now()`,
            [ENVIRONMENT,regionId,JSON.stringify({ en: region.name || '' }),region.country_code || null,region.type || null,JSON.stringify(region)],
          );
        }
        await publishClient.query(
          `INSERT INTO hotels(environment,hid,legacy_id,name,description,address,postal_code,latitude,longitude,country_code,country_filter_value,region_id,region_name,star_rating,property_type,facilities,images,check_in_time,check_in_time_end,check_out_time,policies,raw_content,is_deleted,deleted_at)
           VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15,$16::jsonb,$17::jsonb,$18,$19,$20,$21::jsonb,$22::jsonb,false,NULL)
           ON CONFLICT(environment,hid) DO UPDATE SET legacy_id=EXCLUDED.legacy_id,name=EXCLUDED.name,description=EXCLUDED.description,
            address=EXCLUDED.address,postal_code=EXCLUDED.postal_code,latitude=EXCLUDED.latitude,longitude=EXCLUDED.longitude,
            country_code=EXCLUDED.country_code,country_filter_value=EXCLUDED.country_filter_value,region_id=EXCLUDED.region_id,region_name=EXCLUDED.region_name,star_rating=EXCLUDED.star_rating,
            property_type=EXCLUDED.property_type,facilities=EXCLUDED.facilities,images=EXCLUDED.images,check_in_time=EXCLUDED.check_in_time,
            check_in_time_end=EXCLUDED.check_in_time_end,check_out_time=EXCLUDED.check_out_time,policies=EXCLUDED.policies,
            raw_content=EXCLUDED.raw_content,is_deleted=false,deleted_at=NULL,last_synced_at=now()`,
          [ENVIRONMENT,row.hid,c.id || null,c.name || null,JSON.stringify(descriptions),c.address || null,c.postal_code || null,
            Number.isFinite(c.latitude) ? c.latitude : null,Number.isFinite(c.longitude) ? c.longitude : null,region.country_code || null,
            row.country_filter_value,regionId,JSON.stringify(region),Number.isInteger(c.star_rating) ? c.star_rating : null,
            c.kind || null,JSON.stringify(facilities),JSON.stringify(images),c.check_in_time || null,c.check_in_time_end || null,
            c.check_out_time || null,JSON.stringify(policies),JSON.stringify(c)],
        );
        await publishClient.query('DELETE FROM hotel_room_groups WHERE environment=$1 AND hid=$2', [ENVIRONMENT,row.hid]);
        for (const room of Array.isArray(c.room_groups) ? c.room_groups : []) {
          const roomKey = crypto.createHash('sha256').update(JSON.stringify(room.rg_ext || room.name || room)).digest('hex');
          const roomImages = Array.isArray(room.images_ext) ? room.images_ext : (Array.isArray(room.images) ? room.images.map((url) => ({ url })) : []);
          await publishClient.query(
            `INSERT INTO hotel_room_groups(environment,hid,room_key,name,room_id,amenities,images,raw_data)
             VALUES($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,$8::jsonb)`,
            [ENVIRONMENT,row.hid,roomKey,room.name || null,JSON.stringify(room.rg_ext || {}),JSON.stringify(room.room_amenities || []),JSON.stringify(roomImages),JSON.stringify(room)],
          );
        }
        await publishClient.query('DELETE FROM hotel_amenities WHERE environment=$1 AND hid=$2', [ENVIRONMENT,row.hid]);
        for (const group of facilities) {
          for (const name of group.amenities || []) {
            await publishClient.query('INSERT INTO hotel_amenities(environment,hid,amenity_group,amenity_name,is_free) VALUES($1,$2,$3,$4,true) ON CONFLICT DO NOTHING', [ENVIRONMENT,row.hid,group.group_name || '',String(name)]);
          }
          for (const name of group.non_free_amenities || []) {
            await publishClient.query('INSERT INTO hotel_amenities(environment,hid,amenity_group,amenity_name,is_free) VALUES($1,$2,$3,$4,false) ON CONFLICT DO NOTHING', [ENVIRONMENT,row.hid,group.group_name || '',String(name)]);
          }
        }
        await publishClient.query('DELETE FROM hotel_images WHERE environment=$1 AND hid=$2', [ENVIRONMENT,row.hid]);
        for (let index = 0; index < images.length; index += 1) {
          const item = images[index];
          if (typeof item?.url !== 'string') continue;
          await publishClient.query('INSERT INTO hotel_images(environment,hid,image_url,category_slug,image_order) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING', [ENVIRONMENT,row.hid,item.url,item.category_slug || null,index]);
        }
      }
      const fullSnapshot = candidateHids.length > 0 && hids.length === candidateHids.length && staged.rowCount === candidateHids.length;
      if (fullSnapshot) {
        for (const country of countryValues) {
          const currentCountryHids = staged.rows
            .filter((row) => String(row.country_filter_value) === String(country.value))
            .map((row) => row.hid);
          await publishClient.query(
            `UPDATE hotels SET is_deleted=true,deleted_at=now()
             WHERE environment=$1 AND country_filter_value=$2 AND is_deleted=false
               AND NOT (hid = ANY($3::bigint[]))`,
            [ENVIRONMENT,String(country.value),currentCountryHids],
          );
        }
      }
      await publishClient.query('DELETE FROM hotel_import_staging WHERE run_id=$1', [runId]);
      await publishClient.query(`UPDATE ratehawk_sync_logs SET status='succeeded',finished_at=now(),items_seen=$2,items_written=$2 WHERE id=$1`, [runId,staged.rowCount]);
      await publishClient.query('COMMIT');
      return { syncId: runId, selectedHotelIds: hids.length, importedHotels: staged.rowCount, scope: countries, cappedAt: maxHotels,
        completeScopeReconciled: fullSnapshot, deletedHotelsMarked: fullSnapshot ? 'Hotels absent from fully retrieved country snapshots were soft-deleted.' : 0 };
    } catch (error) {
      await publishClient.query('ROLLBACK').catch(() => {});
      throw error;
    } finally { publishClient.release(); }
  } catch (error) {
    await pool.query('DELETE FROM hotel_import_staging WHERE run_id=$1', [runId]).catch(() => {});
    await pool.query(`UPDATE ratehawk_sync_logs SET status='failed',finished_at=now(),items_seen=$2,errors=$3::jsonb WHERE id=$1`,
      [runId,imported,JSON.stringify([{ message: 'Import failed before publish; existing catalogue was preserved.' }])]).catch(() => {});
    throw error;
  }
}

async function getSyncErrors() {
  const pool = getPool();
  const result = await pool.query(
    `SELECT id,operation,status,started_at,finished_at,items_seen,items_written,errors,details
     FROM ratehawk_sync_logs WHERE environment=$1 AND (status IN ('failed','partial') OR jsonb_array_length(errors)>0)
     ORDER BY id DESC LIMIT 100`, [ENVIRONMENT],
  );
  return result.rows;
}

module.exports = { fetchReferenceData, syncReferenceData, discoverInventory, getAdminStatus, startControlledImport, getSyncErrors };
