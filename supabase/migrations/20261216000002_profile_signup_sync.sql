-- Auto-create public.profiles rows on Supabase auth.users signup
-- and provide a SECURITY DEFINER RPC for authenticated profile updates.

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_display_name TEXT;
    v_phone_number TEXT;
BEGIN
    v_display_name := COALESCE(
        NULLIF(trim(NEW.raw_user_meta_data->>'display_name'), ''),
        NULLIF(trim(split_part(COALESCE(NEW.email, ''), '@', 1)), ''),
        'Citizen Safety User'
    );
    v_phone_number := NULLIF(trim(COALESCE(NEW.raw_user_meta_data->>'phone_number', '')), '');

    INSERT INTO public.profiles (id, display_name, phone_number)
    VALUES (NEW.id, v_display_name, v_phone_number)
    ON CONFLICT (id) DO UPDATE
    SET
        display_name = COALESCE(NULLIF(trim(public.profiles.display_name), ''), EXCLUDED.display_name),
        phone_number = COALESCE(public.profiles.phone_number, EXCLUDED.phone_number),
        updated_at   = now();

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE PROCEDURE public.handle_new_user();

-- Backfill any auth.users accounts created before this trigger existed.
INSERT INTO public.profiles (id, display_name, phone_number)
SELECT
    u.id,
    COALESCE(
        NULLIF(trim(u.raw_user_meta_data->>'display_name'), ''),
        NULLIF(trim(split_part(COALESCE(u.email, ''), '@', 1)), ''),
        'Citizen Safety User'
    ),
    NULLIF(trim(COALESCE(u.raw_user_meta_data->>'phone_number', '')), '')
FROM auth.users u
WHERE NOT EXISTS (
    SELECT 1 FROM public.profiles p WHERE p.id = u.id
)
ON CONFLICT (id) DO NOTHING;

-- Upsert caller's own profile (self-healing read + PATCH /me support).
CREATE OR REPLACE FUNCTION public.upsert_my_profile(
    p_user_id UUID,
    p_display_name TEXT,
    p_phone_number TEXT DEFAULT NULL
)
RETURNS SETOF public.profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_name TEXT := trim(COALESCE(p_display_name, ''));
    v_phone TEXT := NULLIF(trim(COALESCE(p_phone_number, '')), '');
    v_row public.profiles%ROWTYPE;
BEGIN
    IF auth.uid() IS DISTINCT FROM p_user_id THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    IF char_length(v_name) < 1 OR char_length(v_name) > 120 THEN
        RAISE EXCEPTION 'INVALID_DISPLAY_NAME' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.profiles (id, display_name, phone_number)
    VALUES (p_user_id, v_name, v_phone)
    ON CONFLICT (id) DO UPDATE
    SET
        display_name = EXCLUDED.display_name,
        phone_number = COALESCE(EXCLUDED.phone_number, public.profiles.phone_number),
        updated_at   = now()
    RETURNING * INTO v_row;

    RETURN NEXT v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.upsert_my_profile(UUID, TEXT, TEXT) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.upsert_my_profile(UUID, TEXT, TEXT) TO authenticated;
