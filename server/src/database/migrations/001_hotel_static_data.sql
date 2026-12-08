CREATE TABLE IF NOT EXISTS hotel_countries (
  environment text NOT NULL CHECK (environment IN ('sandbox', 'production')),
  country_filter_value text NOT NULL,
  country_name text NOT NULL,
  country_code char(2),
  raw_data jsonb NOT NULL,
  synced_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (environment, country_filter_value)
);

CREATE TABLE IF NOT EXISTS hotel_regions (
  environment text NOT NULL CHECK (environment IN ('sandbox', 'production')),
  id bigint NOT NULL,
  name jsonb NOT NULL DEFAULT '{}'::jsonb,
  country_name jsonb NOT NULL DEFAULT '{}'::jsonb,
  country_code char(2),
  region_type text,
  center jsonb NOT NULL DEFAULT '{}'::jsonb,
  hids bigint[] NOT NULL DEFAULT '{}',
  raw_data jsonb NOT NULL,
  synced_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (environment, id)
);

CREATE TABLE IF NOT EXISTS hotel_static_dictionaries (
  environment text NOT NULL CHECK (environment IN ('sandbox', 'production')),
  dictionary_key text NOT NULL,
  data jsonb NOT NULL,
  synced_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (environment, dictionary_key)
);

CREATE TABLE IF NOT EXISTS ratehawk_sync_logs (
  id bigserial PRIMARY KEY,
  environment text NOT NULL CHECK (environment IN ('sandbox', 'production')),
  operation text NOT NULL,
  status text NOT NULL CHECK (status IN ('running', 'succeeded', 'failed', 'partial')),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  items_seen integer NOT NULL DEFAULT 0,
  items_written integer NOT NULL DEFAULT 0,
  errors jsonb NOT NULL DEFAULT '[]'::jsonb,
  details jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS hotels (
  environment text NOT NULL CHECK (environment IN ('sandbox', 'production')),
  hid bigint NOT NULL CHECK (hid > 0),
  legacy_id text,
  name text,
  description jsonb NOT NULL DEFAULT '[]'::jsonb,
  address text,
  postal_code text,
  latitude double precision,
  longitude double precision,
  country_code char(2),
  country_filter_value text,
  region_id bigint,
  region_name jsonb NOT NULL DEFAULT '{}'::jsonb,
  star_rating smallint,
  property_type text,
  facilities jsonb NOT NULL DEFAULT '[]'::jsonb,
  images jsonb NOT NULL DEFAULT '[]'::jsonb,
  check_in_time text,
  check_in_time_end text,
  check_out_time text,
  policies jsonb NOT NULL DEFAULT '{}'::jsonb,
  raw_content jsonb NOT NULL,
  last_synced_at timestamptz NOT NULL DEFAULT now(),
  is_deleted boolean NOT NULL DEFAULT false,
  deleted_at timestamptz,
  PRIMARY KEY (environment, hid),
  FOREIGN KEY (environment, region_id) REFERENCES hotel_regions(environment, id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX IF NOT EXISTS hotels_region_idx ON hotels(environment, region_id);
CREATE INDEX IF NOT EXISTS hotels_country_idx ON hotels(environment, country_code);
CREATE INDEX IF NOT EXISTS hotels_deleted_idx ON hotels(environment, is_deleted);

CREATE TABLE IF NOT EXISTS hotel_room_groups (
  environment text NOT NULL,
  hid bigint NOT NULL,
  room_key text NOT NULL,
  name text,
  room_id jsonb NOT NULL DEFAULT '{}'::jsonb,
  amenities jsonb NOT NULL DEFAULT '[]'::jsonb,
  images jsonb NOT NULL DEFAULT '[]'::jsonb,
  raw_data jsonb NOT NULL,
  last_synced_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (environment, hid, room_key),
  FOREIGN KEY (environment, hid) REFERENCES hotels(environment, hid) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS hotel_images (
  id bigserial PRIMARY KEY,
  environment text NOT NULL,
  hid bigint NOT NULL,
  room_key text,
  image_url text NOT NULL,
  category_slug text,
  image_order integer NOT NULL DEFAULT 0,
  UNIQUE (environment, hid, room_key, image_url),
  FOREIGN KEY (environment, hid) REFERENCES hotels(environment, hid) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS hotel_amenities (
  environment text NOT NULL,
  hid bigint NOT NULL,
  amenity_group text NOT NULL DEFAULT '',
  amenity_name text NOT NULL,
  is_free boolean NOT NULL DEFAULT true,
  PRIMARY KEY (environment, hid, amenity_group, amenity_name, is_free),
  FOREIGN KEY (environment, hid) REFERENCES hotels(environment, hid) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS hotel_import_staging (
  run_id bigint NOT NULL REFERENCES ratehawk_sync_logs(id) ON DELETE CASCADE,
  environment text NOT NULL CHECK (environment IN ('sandbox', 'production')),
  hid bigint NOT NULL,
  country_filter_value text,
  content jsonb NOT NULL,
  staged_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, hid)
);
