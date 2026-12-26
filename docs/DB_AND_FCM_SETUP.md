# Citizen Safety — Supabase Database & Firebase FCM Setup Guide

## 1. Supabase Database Migrations

Apply all SQL migrations in `supabase/migrations/` in exact timestamp order using the Supabase SQL Editor or Supabase CLI (`supabase link` → `supabase db push`):

1. `20261003000001_initial_schema.sql` — Core tables (`profiles`, `guardian_invites`, `guardian_links`, `incidents`, `incident_locations`, `alert_deliveries`, `incident_acknowledgements`, `journeys`) + RLS
2. `20261003000002_m2_acknowledge_rpc.sql` — Guardian acknowledgement RPC
3. `20261005000001_m3_guardian_journey_security.sql` — Guardian invite/link/journey security RPCs
4. `20261006000001_fix_backend_rpc_ambiguities.sql` — Explicit constraint & table aliases
5. `20261006000002_qualify_invite_update.sql` — Qualified invite update
6. `20261006000003_harden_rpc_grants_and_enable_jobs.sql` — Strict RPC grants & `pg_cron` jobs
7. `20261209000001_user_live_locations.sql` — `user_live_locations` table + Supabase Realtime publication
8. `20261216000001_devices_and_fcm_push.sql` — `public.devices` push token table + RLS + `register_device_token`, `revoke_device_token`, `get_guardian_push_tokens`, `revoke_stale_push_token` RPCs
9. `20261216000002_profile_signup_sync.sql` — `on_auth_user_created` trigger syncing `auth.users` → `public.profiles` + `upsert_my_profile` RPC
10. `20261216000003_safety_zones_postgis.sql` — PostGIS `safety_zones` + `safety_zone_verifications` + GiST index + `get_nearby_safety_zones` & `verify_safety_zone` RPCs
11. `20261226000001_disable_mock_alert_cron.sql` — Unschedules `sheild-mock-alerts` `pg_cron` job and gates `process_mock_alert_deliveries` off by default in production

## 2. Environment Files

- **Backend (`backend/.env` from `backend/.env.example`)**:
  - `SUPABASE_URL`, `SUPABASE_KEY` (anon/publishable key; requests forward caller JWT)
  - `SUPABASE_JWT_ISSUER`, `SUPABASE_JWT_AUDIENCE`, `SUPABASE_JWKS_URL`
  - `DATABASE_URL`
  - `ALERT_PROVIDER="mock"` (or `"fcm"` once Firebase service account is configured)
- **Mobile (`mobile/.env` from `mobile/.env.example`)**:
  - `EXPO_PUBLIC_API_URL` (use PC LAN IP for physical Android devices)
  - `EXPO_PUBLIC_SUPABASE_URL`
  - `EXPO_PUBLIC_SUPABASE_ANON_KEY`
- **Guardian Web (`guardian-web/.env.local` from `guardian-web/.env.example`)**:
  - `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_API_BASE_URL`

## 3. Firebase Cloud Messaging (FCM HTTP v1)

1. In Firebase Console, register an Android app with package **`com.sheildai.mobile`**.
2. Download `google-services.json`, place it in `mobile/android/app/google-services.json` (and/or `mobile/google-services.json` with `"googleServicesFile": "./google-services.json"` under `expo.android` in `mobile/app.json`).
   - `mobile/android/app/build.gradle` automatically applies `com.google.gms.google-services` when `google-services.json` is present.
3. Rebuild the Android custom dev client (`npx expo run:android` or EAS build).
4. In Firebase Console → **Project Settings → Service Accounts**, generate a private key JSON for the backend **only** (never place it in `mobile/` or `guardian-web/`), and set in `backend/.env`:
   - `ALERT_PROVIDER="fcm"`
   - `FCM_PROJECT_ID="<firebase-project-id>"`
   - `FCM_SERVICE_ACCOUNT_FILE="<path-to-service-account.json>"` (or `FCM_SERVICE_ACCOUNT_JSON`)
