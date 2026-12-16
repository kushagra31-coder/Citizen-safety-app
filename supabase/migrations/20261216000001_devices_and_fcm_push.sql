-- Device push token registration & FCM delivery authorization
-- Stores per-user FCM device tokens with strict owner-only RLS and
-- SECURITY DEFINER RPCs for guardian push dispatch and stale-token cleanup.

CREATE TABLE IF NOT EXISTS public.devices (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    fcm_token    TEXT NOT NULL CHECK (char_length(trim(fcm_token)) >= 16 AND char_length(fcm_token) <= 4096),
    platform     TEXT NOT NULL DEFAULT 'android' CHECK (platform IN ('android', 'ios', 'web')),
    device_name  TEXT CHECK (device_name IS NULL OR char_length(device_name) <= 120),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    revoked_at   TIMESTAMPTZ,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_devices_user_token UNIQUE (user_id, fcm_token)
);

CREATE INDEX IF NOT EXISTS idx_devices_user_active
    ON public.devices(user_id, last_seen_at DESC)
    WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_devices_fcm_token
    ON public.devices(fcm_token);

DROP TRIGGER IF EXISTS update_devices_updated_at ON public.devices;
CREATE TRIGGER update_devices_updated_at
    BEFORE UPDATE ON public.devices
    FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();

ALTER TABLE public.devices ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view their own devices" ON public.devices;
CREATE POLICY "Users can view their own devices"
    ON public.devices FOR SELECT
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can register their own devices" ON public.devices;
CREATE POLICY "Users can register their own devices"
    ON public.devices FOR INSERT
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own devices" ON public.devices;
CREATE POLICY "Users can update their own devices"
    ON public.devices FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete their own devices" ON public.devices;
CREATE POLICY "Users can delete their own devices"
    ON public.devices FOR DELETE
    USING (auth.uid() = user_id);

-- Upsert a push token for the authenticated caller, reactivating it if previously revoked.
CREATE OR REPLACE FUNCTION public.register_device_token(
    p_user_id UUID,
    p_fcm_token TEXT,
    p_platform TEXT DEFAULT 'android',
    p_device_name TEXT DEFAULT NULL
)
RETURNS SETOF public.devices
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_token TEXT := trim(COALESCE(p_fcm_token, ''));
    v_platform TEXT := lower(trim(COALESCE(p_platform, 'android')));
    v_name TEXT := NULLIF(trim(COALESCE(p_device_name, '')), '');
    v_row public.devices%ROWTYPE;
BEGIN
    IF auth.uid() IS DISTINCT FROM p_user_id THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    IF char_length(v_token) < 16 OR char_length(v_token) > 4096 THEN
        RAISE EXCEPTION 'INVALID_FCM_TOKEN' USING ERRCODE = '22023';
    END IF;

    IF v_platform NOT IN ('android', 'ios', 'web') THEN
        RAISE EXCEPTION 'INVALID_PLATFORM' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.devices (user_id, fcm_token, platform, device_name, last_seen_at, revoked_at)
    VALUES (p_user_id, v_token, v_platform, v_name, now(), NULL)
    ON CONFLICT ON CONSTRAINT uq_devices_user_token DO UPDATE
    SET
        platform     = EXCLUDED.platform,
        device_name  = COALESCE(EXCLUDED.device_name, public.devices.device_name),
        last_seen_at = now(),
        revoked_at   = NULL,
        updated_at   = now()
    RETURNING * INTO v_row;

    RETURN NEXT v_row;
END;
$$;

-- Soft-revoke a registered device owned by the authenticated caller.
CREATE OR REPLACE FUNCTION public.revoke_device_token(
    p_user_id UUID,
    p_device_id UUID
)
RETURNS SETOF public.devices
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_row public.devices%ROWTYPE;
BEGIN
    IF auth.uid() IS DISTINCT FROM p_user_id THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    UPDATE public.devices d
    SET
        revoked_at = COALESCE(d.revoked_at, now()),
        updated_at = now()
    WHERE d.id = p_device_id
      AND d.user_id = p_user_id
    RETURNING * INTO v_row;

    IF v_row.id IS NOT NULL THEN
        RETURN NEXT v_row;
    END IF;
END;
$$;

-- Fetch active push tokens for an accepted, non-revoked guardian of the caller.
CREATE OR REPLACE FUNCTION public.get_guardian_push_tokens(
    p_owner_id UUID,
    p_guardian_id UUID
)
RETURNS TABLE (
    device_id UUID,
    fcm_token TEXT,
    platform TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF auth.uid() IS DISTINCT FROM p_owner_id THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.guardian_links gl
        WHERE gl.owner_id = p_owner_id
          AND gl.guardian_id = p_guardian_id
          AND gl.status = 'accepted'
          AND gl.revoked_at IS NULL
    ) THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
    SELECT d.id AS device_id, d.fcm_token, d.platform
    FROM public.devices d
    WHERE d.user_id = p_guardian_id
      AND d.revoked_at IS NULL
    ORDER BY d.last_seen_at DESC;
END;
$$;

-- Mark a guardian's stale/unregistered FCM token revoked when FCM rejects it.
CREATE OR REPLACE FUNCTION public.revoke_stale_push_token(
    p_owner_id UUID,
    p_guardian_id UUID,
    p_device_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF auth.uid() IS DISTINCT FROM p_owner_id THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.guardian_links gl
        WHERE gl.owner_id = p_owner_id
          AND gl.guardian_id = p_guardian_id
          AND gl.status = 'accepted'
          AND gl.revoked_at IS NULL
    ) THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    UPDATE public.devices d
    SET
        revoked_at = COALESCE(d.revoked_at, now()),
        updated_at = now()
    WHERE d.id = p_device_id
      AND d.user_id = p_guardian_id;
END;
$$;

REVOKE ALL ON FUNCTION public.register_device_token(UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.register_device_token(UUID, TEXT, TEXT, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.revoke_device_token(UUID, UUID) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.revoke_device_token(UUID, UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.get_guardian_push_tokens(UUID, UUID) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.get_guardian_push_tokens(UUID, UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.revoke_stale_push_token(UUID, UUID, UUID) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.revoke_stale_push_token(UUID, UUID, UUID) TO authenticated;
