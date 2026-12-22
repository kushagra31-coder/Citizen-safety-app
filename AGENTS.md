# AGENTS.md — Citizen Safety (SHEild-AI) project rules for AI agents

Read `ORCHESTRATOR.md` first for workflow. This file is project-specific ground truth.

## Project identity
- Citizen Safety app (codename SHEild-AI), minor project, Team Cache (G3), AITR Indore.
- Repo: `kushagra31-coder/Citizen-safety-app`. Stack: Expo SDK 54, React Native 0.81, TypeScript, expo-router, MapLibre, Supabase (PostgreSQL/Auth/RLS), FastAPI backend on Render, Firebase FCM.
- Team: Kushagra (lead — research & database design), Bhagyesh (tech lead), Harshit (backend), Aanchal (frontend).

## Architecture map (read before editing that area)
- `mobile/app/(tabs)/` — screens: index (Protection), guardians, journey, triggers, incident (Log).
- `mobile/src/services/` — direct-sos (native bridge), emergency-contacts (SMS/call/handoff), offline-outbox, live-location, location-trail, voice-trigger, shake-detector, push-notifications, api, auth, supabase.
- `mobile/android/.../DirectSosModule.kt` — native SmsManager + ACTION_CALL with sent/delivery receipts. Native changes need a new EAS build, OTA is not enough.
- `mobile/src/theme/tokens.ts` — Midnight Shield design tokens. `design.md` is the design authority; no hard-coded hex in screens, no emoji icons (use `@expo/vector-icons`).
- `mobile/src/components/DiagnosticsModal.tsx` — hidden dev/diagnostics (long-press version footer). Developer simulators live ONLY here, never on Home.
- `backend/` — FastAPI. `supabase/migrations/` — schema (10 public tables, RLS on all). `guardian-web/` — guardian dashboard.
- Docs: `architecture.md`, `design.md`, `docs/DB_AND_FCM_SETUP.md`, `docs/backend-runbook.md`, `docs/mobile-testing.md`.

## Hard rules
1. **112 is always a one-tap dialer** (`tel:112`, labeled "opens dialer"). Android forbids auto-calling emergency numbers from normal apps. Never attempt it.
2. **No silent fallbacks** in SOS paths. Native SMS/call failure must show its reason (permission denied, module unavailable, carrier error) in UI + diagnostics.
3. **No fake data as real:** no hard-coded city coordinates, no unlabelled demo hazards, no unverified tracking domains. SMS contains coordinates + Google Maps link unless a real guardian-web URL is configured in `app-config.ts`.
4. **Privacy:** mask guardian phone numbers by default (last 4), locality instead of raw coordinates on Home. Never commit secrets, service-account JSON, or `.env` values. Supabase anon/publishable key is public by design; service-role key never ships in the app.
5. **Honest status:** alert delivery states (queued → server received → push accepted → guardian ack) must map to real events with timestamps; unknown = "Unknown", never fake progression. `MockAlertProvider`/demo mode must be labeled as such.
6. **Permissions:** SEND_SMS/CALL_PHONE requested at calm moments with explanation; degraded state card if denied; never prompt-loop during SOS.
7. **Commits:** Conventional Commits, logical groups, typecheck + tests green before commit, no 0-byte files, unrelated untracked files (installers, `.winmd`) never staged.

## Commands
- Typecheck: `cd mobile && npm run typecheck`
- Tests: `cd mobile && npm test`
- Preview APK (native changes): `cd mobile && eas build -p android --profile preview`
- OTA (JS-only changes): push to main; GitHub Actions `eas-update.yml` publishes to preview channel (runtimeVersion 1.1.0).

## Current known-open items (update this list, don't rediscover)
- Silent SMS + direct call: implemented with carrier receipts (`22d359c`+); EAS preview APK `351c860d` (`4944dc5`) compiled cleanly, **not yet proven on a physical device** — needs on-device test (Diagnostics must show per-recipient `sent`).
- FCM live status on Render unproven from repo (dashboard-only secrets `FCM_PROJECT_ID`, `FCM_SERVICE_ACCOUNT_JSON`).
- Firebase API-key restriction check in Google Cloud Console still open.
- Evidence recorder is preview mode (no encrypted local recording/upload yet).
- CI1 sheet APK link swap pending device-test pass + Kushagra's decision.
