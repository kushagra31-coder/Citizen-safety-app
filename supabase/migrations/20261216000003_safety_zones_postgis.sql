-- Community safety zones, hazards, and safe havens backed by PostGIS geography + GiST index.

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE IF NOT EXISTS public.safety_zones (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    reporter_id    UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    zone_kind      TEXT NOT NULL DEFAULT 'hazard' CHECK (zone_kind IN ('hazard', 'crowd_zone')),
    report_type    TEXT NOT NULL CHECK (
        report_type IN ('DARK_STREET', 'HARASSMENT', 'POLICE_BOOTH', 'SAFE_HAVEN', 'SUSPICIOUS_ACTIVITY', 'CROWD_ZONE')
    ),
    title          TEXT NOT NULL CHECK (char_length(trim(title)) >= 1 AND char_length(title) <= 160),
    description    TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 500),
    latitude       DOUBLE PRECISION NOT NULL CHECK (latitude >= -90.0 AND latitude <= 90.0),
    longitude      DOUBLE PRECISION NOT NULL CHECK (longitude >= -180.0 AND longitude <= 180.0),
    radius_meters  INTEGER NOT NULL DEFAULT 150 CHECK (radius_meters >= 10 AND radius_meters <= 10000),
    severity       TEXT NOT NULL CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'SAFE')),
    safety_score   REAL CHECK (safety_score IS NULL OR (safety_score >= 0.0 AND safety_score <= 10.0)),
    density_level  TEXT CHECK (density_level IS NULL OR density_level IN ('HIGH', 'MODERATE', 'LOW_DESERTED')),
    verified_count INTEGER NOT NULL DEFAULT 1 CHECK (verified_count >= 0),
    location       GEOGRAPHY(Point, 4326),
    expires_at     TIMESTAMPTZ,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_safety_zones_location_gist
    ON public.safety_zones USING GIST (location);

CREATE INDEX IF NOT EXISTS idx_safety_zones_kind_severity
    ON public.safety_zones(zone_kind, severity, created_at DESC);

CREATE OR REPLACE FUNCTION public.sync_safety_zone_geography()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, extensions, pg_temp
AS $$
BEGIN
    NEW.location := ST_SetSRID(ST_MakePoint(NEW.longitude, NEW.latitude), 4326)::geography;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_safety_zones_sync_geography ON public.safety_zones;
CREATE TRIGGER trg_safety_zones_sync_geography
    BEFORE INSERT OR UPDATE OF latitude, longitude ON public.safety_zones
    FOR EACH ROW EXECUTE PROCEDURE public.sync_safety_zone_geography();

DROP TRIGGER IF EXISTS update_safety_zones_updated_at ON public.safety_zones;
CREATE TRIGGER update_safety_zones_updated_at
    BEFORE UPDATE ON public.safety_zones
    FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();

CREATE TABLE IF NOT EXISTS public.safety_zone_verifications (
    zone_id    UUID NOT NULL REFERENCES public.safety_zones(id) ON DELETE CASCADE,
    user_id    UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (zone_id, user_id)
);

ALTER TABLE public.safety_zones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.safety_zone_verifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated users can read active safety zones" ON public.safety_zones;
CREATE POLICY "Authenticated users can read active safety zones"
    ON public.safety_zones FOR SELECT
    USING (auth.uid() IS NOT NULL AND (expires_at IS NULL OR expires_at > now()));

DROP POLICY IF EXISTS "Users can report safety zones" ON public.safety_zones;
CREATE POLICY "Users can report safety zones"
    ON public.safety_zones FOR INSERT
    WITH CHECK (auth.uid() = reporter_id);

DROP POLICY IF EXISTS "Reporters can update own safety zones" ON public.safety_zones;
CREATE POLICY "Reporters can update own safety zones"
    ON public.safety_zones FOR UPDATE
    USING (auth.uid() = reporter_id)
    WITH CHECK (auth.uid() = reporter_id);

DROP POLICY IF EXISTS "Reporters can delete own safety zones" ON public.safety_zones;
CREATE POLICY "Reporters can delete own safety zones"
    ON public.safety_zones FOR DELETE
    USING (auth.uid() = reporter_id);

DROP POLICY IF EXISTS "Users can view own zone verifications" ON public.safety_zone_verifications;
CREATE POLICY "Users can view own zone verifications"
    ON public.safety_zone_verifications FOR SELECT
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can verify safety zones" ON public.safety_zone_verifications;
CREATE POLICY "Users can verify safety zones"
    ON public.safety_zone_verifications FOR INSERT
    WITH CHECK (auth.uid() = user_id);

-- Return active safety zones within p_radius_m meters using the PostGIS GiST index.
CREATE OR REPLACE FUNCTION public.get_nearby_safety_zones(
    p_lat DOUBLE PRECISION,
    p_lon DOUBLE PRECISION,
    p_radius_m DOUBLE PRECISION DEFAULT 5000.0
)
RETURNS TABLE (
    id UUID,
    reporter_id UUID,
    zone_kind TEXT,
    report_type TEXT,
    title TEXT,
    description TEXT,
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    radius_meters INTEGER,
    severity TEXT,
    safety_score REAL,
    density_level TEXT,
    verified_count INTEGER,
    distance_meters DOUBLE PRECISION,
    expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
    v_origin GEOGRAPHY;
    v_radius DOUBLE PRECISION := LEAST(GREATEST(COALESCE(p_radius_m, 5000.0), 50.0), 50000.0);
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
    END IF;

    IF p_lat < -90.0 OR p_lat > 90.0 OR p_lon < -180.0 OR p_lon > 180.0 THEN
        RAISE EXCEPTION 'INVALID_COORDINATES' USING ERRCODE = '22023';
    END IF;

    v_origin := ST_SetSRID(ST_MakePoint(p_lon, p_lat), 4326)::geography;

    RETURN QUERY
    SELECT
        sz.id,
        sz.reporter_id,
        sz.zone_kind,
        sz.report_type,
        sz.title,
        sz.description,
        sz.latitude,
        sz.longitude,
        sz.radius_meters,
        sz.severity,
        sz.safety_score,
        sz.density_level,
        sz.verified_count,
        ST_Distance(sz.location, v_origin) AS distance_meters,
        sz.expires_at,
        sz.created_at,
        sz.updated_at
    FROM public.safety_zones sz
    WHERE (sz.expires_at IS NULL OR sz.expires_at > now())
      AND sz.location IS NOT NULL
      AND ST_DWithin(sz.location, v_origin, v_radius)
    ORDER BY distance_meters ASC, sz.created_at DESC
    LIMIT 200;
END;
$$;

-- Idempotently increment verified_count once per user per zone.
CREATE OR REPLACE FUNCTION public.verify_safety_zone(
    p_zone_id UUID,
    p_user_id UUID
)
RETURNS SETOF public.safety_zones
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
    v_inserted BOOLEAN := false;
    v_row public.safety_zones%ROWTYPE;
BEGIN
    IF auth.uid() IS DISTINCT FROM p_user_id THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.safety_zones sz
        WHERE sz.id = p_zone_id AND (sz.expires_at IS NULL OR sz.expires_at > now())
    ) THEN
        RETURN;
    END IF;

    INSERT INTO public.safety_zone_verifications (zone_id, user_id)
    VALUES (p_zone_id, p_user_id)
    ON CONFLICT (zone_id, user_id) DO NOTHING;

    GET DIAGNOSTICS v_inserted = ROW_COUNT;

    IF v_inserted THEN
        UPDATE public.safety_zones sz
        SET verified_count = sz.verified_count + 1, updated_at = now()
        WHERE sz.id = p_zone_id
        RETURNING * INTO v_row;
    ELSE
        SELECT * INTO v_row FROM public.safety_zones sz WHERE sz.id = p_zone_id;
    END IF;

    IF v_row.id IS NOT NULL THEN
        RETURN NEXT v_row;
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.get_nearby_safety_zones(DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.get_nearby_safety_zones(DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION) TO authenticated;

REVOKE ALL ON FUNCTION public.verify_safety_zone(UUID, UUID) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.verify_safety_zone(UUID, UUID) TO authenticated;
