-- Optional database extensions (PostGIS, TimescaleDB, pgvector), re-applied on every start by src/db/migrate.ts.
-- Same guarded blocks as migrations 0007 and 0008. Every step is idempotent and skipped on plain Postgres, so this is
-- safe to run any time. It matters after restoring a dump from plain Postgres into the PostGIS/TimescaleDB image:
-- the restored migration journal says 0007/0008 already ran, so without this the spatial columns, the positions
-- hypertable and the vector column would never be added.
-- Optional PostGIS and TimescaleDB. Each step is guarded: on plain Postgres (or without the right to create extensions) it is skipped with a notice.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'postgis') THEN
    BEGIN
      CREATE EXTENSION IF NOT EXISTS postgis;
    EXCEPTION WHEN others THEN RAISE NOTICE 'postgis not enabled: %', SQLERRM;
    END;
  END IF;
  -- TimescaleDB must be in shared_preload_libraries (the timescaledb-ha image does this); loading it otherwise is a fatal error.
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'timescaledb')
     AND coalesce(current_setting('shared_preload_libraries', true), '') ILIKE '%timescaledb%' THEN
    BEGIN
      CREATE EXTENSION IF NOT EXISTS timescaledb;
    EXCEPTION WHEN others THEN RAISE NOTICE 'timescaledb not enabled: %', SQLERRM;
    END;
  END IF;
END $$;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'postgis') THEN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'positions' AND column_name = 'geog') THEN
      EXECUTE 'ALTER TABLE positions ADD COLUMN geog geography(Point,4326) GENERATED ALWAYS AS (ST_SetSRID(ST_MakePoint(lon, lat), 4326)::geography) STORED';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'parks' AND column_name = 'geog') THEN
      EXECUTE 'ALTER TABLE parks ADD COLUMN geog geography(Point,4326) GENERATED ALWAYS AS (ST_SetSRID(ST_MakePoint(lon, lat), 4326)::geography) STORED';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'trips' AND column_name = 'last_geog') THEN
      EXECUTE 'ALTER TABLE trips ADD COLUMN last_geog geography(Point,4326) GENERATED ALWAYS AS (CASE WHEN last_lat IS NULL OR last_lon IS NULL THEN NULL ELSE ST_SetSRID(ST_MakePoint(last_lon, last_lat), 4326)::geography END) STORED';
    END IF;
    EXECUTE 'CREATE INDEX IF NOT EXISTS positions_geog_gist ON positions USING gist (geog)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS parks_geog_gist ON parks USING gist (geog)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS trips_last_geog_gist ON trips USING gist (last_geog)';
  END IF;
END $$;
DO $$
BEGIN
  -- Geofence zones (migration 0011): the zone outline as geography, for ST_DWithin prefilters on every fix.
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'postgis') AND EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'geofences') THEN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'geofences' AND column_name = 'geog') THEN
      EXECUTE 'ALTER TABLE geofences ADD COLUMN geog geography GENERATED ALWAYS AS (ST_GeomFromGeoJSON(geojson)::geography) STORED';
    END IF;
    EXECUTE 'CREATE INDEX IF NOT EXISTS geofences_geog_gist ON geofences USING gist (geog)';
  END IF;
EXCEPTION WHEN others THEN RAISE NOTICE 'geofences geography column not added: %', SQLERRM;
END $$;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'timescaledb') THEN
    IF NOT EXISTS (SELECT 1 FROM timescaledb_information.hypertables WHERE hypertable_name = 'positions') THEN
      -- A hypertable's unique keys must include the time column.
      EXECUTE 'ALTER TABLE positions DROP CONSTRAINT IF EXISTS positions_pkey';
      EXECUTE 'ALTER TABLE positions ADD PRIMARY KEY (id, at)';
      PERFORM create_hypertable('positions', 'at', chunk_time_interval => interval '1 day', migrate_data => true);
    END IF;
  END IF;
EXCEPTION WHEN others THEN RAISE NOTICE 'positions hypertable not created: %', SQLERRM;
END $$;

-- Optional pgvector. Guarded like PostGIS in 0007: without the extension (or the right to create it) the step is skipped with a
-- notice and similarity is computed from the real[] column instead. With it, an extra "emb" vector column is kept in step.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'vector') THEN
    BEGIN
      CREATE EXTENSION IF NOT EXISTS vector;
    EXCEPTION WHEN others THEN RAISE NOTICE 'pgvector not enabled: %', SQLERRM;
    END;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') THEN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'ai_embeddings' AND column_name = 'emb') THEN
      EXECUTE 'ALTER TABLE ai_embeddings ADD COLUMN emb vector';
    END IF;
  END IF;
EXCEPTION WHEN others THEN RAISE NOTICE 'pgvector column not added: %', SQLERRM;
END $$;
