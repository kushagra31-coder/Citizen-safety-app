# Citizen Safety — Complete Codebase & Feature Summary

> Compact single-file reference covering repository structure, implemented features, file inventory, API/database contracts, recent Android fixes, and test/build status.

---

## 1. Project Overview

**Citizen Safety** is a full-stack personal safety and emergency response platform built around four main modules:

| Module | Stack | Purpose | Location |
| :--- | :--- | :--- | :--- |
| **Mobile App** | Expo SDK `~54.0.37`, React Native `0.81.5`, Expo Router `~6.0.24`, TypeScript, MapLibre RN `^11.5.0` | SOS triggers, live GPS, offline vector maps, Safe Journey, sensors, guardian links | [mobile/](mobile/) |
| **Backend API** | FastAPI, Pydantic v2, PyJWT, HTTPX, Uvicorn (Python) | Auth-verified REST API (`/api/v1`), idempotent incident lifecycle, alert dispatch | [backend/](backend/) |
| **Guardian Web** | React 18, Vite 5, TypeScript, Lucide icons | Guardian portal to monitor active SOS incidents, journeys, contacts, and acknowledge alerts | [guardian-web/](guardian-web/) |
| **Database & Contracts** | Supabase PostgreSQL (RLS + PL/pgSQL RPCs), OpenAPI 3.1.0, JSON Design Tokens | Schema, security triggers, transactional RPCs, shared API/UI specs | [supabase/](supabase/), [packages/](packages/) |

---

## 2. Core Features Implemented

### A. Mobile App (`mobile/`)
1. **Authentication & Session Management** ([AuthContext.tsx](mobile/src/context/AuthContext.tsx), [auth.ts](mobile/src/services/auth.ts), [sign-in.tsx](mobile/app/(auth)/sign-in.tsx))
   - Email/password sign-in and sign-up backed by `@supabase/supabase-js` + AsyncStorage persistence, plus a `loginAsDemo` mode for local/offline walkthroughs.
   - Root layout ([_layout.tsx](mobile/app/_layout.tsx)) redirects between `(auth)` and `(tabs)` based on session state and loads `react-native-get-random-values` first to polyfill Web Crypto in Hermes.
2. **SOS Emergency Dispatch & Resilience** ([index.tsx](mobile/app/(tabs)/index.tsx), [EmergencySOSButton.tsx](mobile/src/components/safety/EmergencySOSButton.tsx), [uuid.ts](mobile/src/utils/uuid.ts))
   - **Hold-to-trigger SOS** with animated progress + 3-second cancellable countdown modal, audible siren (`assets/siren.wav` via `expo-av`), and immediate local/API state transition.
   - **Cryptographic Event IDs**: `generateSecureUUID()` uses `expo-crypto` (`Crypto.randomUUID()`) backed by OS `SecureRandom` / `SecRandomCopyBytes`, with in-flight duplicate lock (`isSosFiringRef`).
   - **Offline Outbox** ([offline-outbox.ts](mobile/src/services/offline-outbox.ts)): Persists unsent SOS payloads (`NOT_SENT`, `PENDING`, `SENT_ACCEPTED`, `FAILED`) in `expo-file-system` (native) or `localStorage` (web) and deduplicates by `client_event_id`.
   - **GPS Handling**: Uses `expo-location`; if denied or disabled, omits `location` instead of fabricating `(0, 0)` coordinates.
3. **Hardware & Voice Safety Triggers** ([triggers.tsx](mobile/app/(tabs)/triggers.tsx), [shake-detector.ts](mobile/src/services/shake-detector.ts), [voice-trigger.ts](mobile/src/services/voice-trigger.ts))
   - **Shake Detection**: Multi-peak `expo-sensors` Accelerometer detector with configurable acceleration threshold, rolling peak window, and 5s cooldown.
   - **Voice Trigger**: Keyword detector (`"help"`, `"bachao"`, `"save me"`, `"madad"`) via `SpeechRecognition` (when available on web/runtime) with microphone permissions and a 3s in-flight debounce (`isVoiceFiringRef`) before dispatching `voice_keyword` SOS.
4. **Native MapLibre Radar & Offline Map Manager** ([SafetyMap.tsx](mobile/src/components/SafetyMap.tsx), [offline-maps.tsx](mobile/app/offline-maps.tsx), [offline-map-manager.ts](mobile/src/services/offline-map-manager.ts))
   - Native MapLibre GL map (`Map`, `Camera`, `GeoJSONSource`, `Layer`, `Marker`) using `[longitude, latitude]` GeoJSON ordering; web builds fall back to a radar status card.
   - **Offline Vector Packs**: Uses MapLibre `OfflineManager` SQLite storage for predefined hubs (Delhi Central, Mumbai Downtown, Bengaluru South) plus a dynamic ~5 km bounding box around live GPS coordinates.
   - **Provider & Licensing Awareness**: Supports production vector tiles via `EXPO_PUBLIC_MAP_API_KEY` (MapTiler zoom 12–15) or Stadia Maps, and falls back cleanly to `demotiles.maplibre.org` clamped to `maxZoom: 6`.
   - **Pack Integrity**: Reconciles `AsyncStorage` metadata with `OfflineManager.getPacks()` so deleted/missing native packs are never falsely shown as `READY`, supports pause/cancel/delete, and calculates storage strictly from `READY` packs.
5. **Safetipin-Style Community Radar & Modals** ([safety-radar.ts](mobile/src/services/safety-radar.ts), [EvidenceRecorderModal.tsx](mobile/src/components/EvidenceRecorderModal.tsx), [LiveShareModal.tsx](mobile/src/components/LiveShareModal.tsx), [ReportHazardModal.tsx](mobile/src/components/ReportHazardModal.tsx))
   - Area safety scoring across 9 parameters (lighting, openness, visibility, crowd density, security presence, walk path, transit access, feeling, gender diversity), crowd footfall zones, and safest-vs-fastest route options.
   - In-app camera evidence recorder modal (`expo-camera`), WhatsApp/SMS/native share live tracking modal, and community hazard pinning persisted locally.
6. **Safe Journey, Guardians & Incident Log** ([journey.tsx](mobile/app/(tabs)/journey.tsx), [guardians.tsx](mobile/app/(tabs)/guardians.tsx), [incident.tsx](mobile/app/(tabs)/incident.tsx), [history.tsx](mobile/app/(tabs)/history.tsx), [api.ts](mobile/src/services/api.ts))
   - Start Safe Journey with destination, ETA, and guardian selection; check-in safely (`/complete`) or cancel (`/cancel`).
   - Guardian management screen & invite link generator.
   - Real-time incident status pipeline (`Queued` → `Received/Accepted` → `Push Sent` → `Guardian Ack`) and incident audit log.
   - All `api.ts` calls enforce a 7-second `AbortController` timeout (`fetchWithTimeout`) and surface retry/LAN configuration UI on timeout instead of spinning indefinitely.

---

### B. Backend API (`backend/`)
Entrypoint: [backend/app/main.py](backend/app/main.py) (FastAPI `"Citizen Safety"`, mounted under `/api/v1`)
- **Middleware & Security**: `RequestIdMiddleware` (`X-Request-ID` tracing), structured HTTP/validation error JSON formatting, CORS config ([config.py](backend/app/core/config.py)), and Supabase JWT auth ([security.py](backend/app/core/security.py) supporting JWKS `RS256`/`ES256` and local `HS256` verification).
- **Endpoints Implemented**:
  - **Health**: `GET /api/v1/health/live`, `GET /api/v1/health/ready` (checks Supabase connectivity)
  - **Incidents** ([incidents.py](backend/app/api/v1/incidents.py)): `POST /incidents` (idempotent via `client_event_id`/`Idempotency-Key`), `GET /incidents`, `GET /incidents/history`, `GET /incidents/{id}`, `POST /incidents/{id}/acknowledge`, `POST /incidents/{id}/resolve`, `GET /incidents/{id}/deliveries`, `POST /incidents/{id}/location`, `GET /incidents/{id}/location`
  - **Guardians** ([guardians.py](backend/app/api/v1/guardians.py)): `POST /guardians/invites`, `POST /guardians/accept`, `GET /guardians`, `GET /guardians/invites`, `GET /guardians/relationships`, `POST /guardians/{link_id}/revoke`, `PATCH /guardians/{link_id}/priority`
  - **Safe Journeys** ([journeys.py](backend/app/api/v1/journeys.py)): `POST /journeys`, `GET /journeys`, `GET /journeys/{id}`, `POST /journeys/{id}/complete`, `POST /journeys/{id}/cancel`, `GET /journeys/{id}/alerts`
  - **Auxiliary routers** (files present in `api/v1/`): `devices.py`, `locations.py`, `me.py`, `health.py`.
- **Alert Delivery Engine** ([alert_provider.py](backend/app/services/alert_provider.py)): `MockAlertProvider` processes queued/failed `alert_deliveries` in stage order up to 5 attempts via Supabase RPCs (`record_incident_alert_result`, `record_incident_alert_failure`).

---

### C. Guardian Web Dashboard (`guardian-web/`)
Entrypoint: [guardian-web/src/App.tsx](guardian-web/src/App.tsx), API client: [guardian-web/src/services/api.ts](guardian-web/src/services/api.ts) (polls every 3s against `http://localhost:8000/api/v1`)
- **Pages**: `Overview`, `Incidents`, `IncidentDetail`, `Journeys`, `Contacts`, `Settings`.
- **Features**: Live backend health indicator, dark/light theme toggle, active SOS acknowledgement (`POST /incidents/{id}/acknowledge`), swipe toast feedback, custom UI components (`MagicBento`, `CardNav`, `LineSidebar`, `Radar`, `SloshGauge`, `AnimatedList`, `SpotlightCard`, `CountUp`, `SpringCheck`, `LatticeLoader`).

---

### D. Supabase Schema & Shared Contracts (`supabase/`, `packages/`)
- **Tables** ([20261003000001_initial_schema.sql](supabase/migrations/20261003000001_initial_schema.sql), [20261005000001_m3_guardian_journey_security.sql](supabase/migrations/20261005000001_m3_guardian_journey_security.sql)):
  `profiles`, `guardian_invites`, `guardian_links`, `incidents`, `incident_locations`, `alert_deliveries`, `incident_acknowledgements`, `journeys`, `journey_alerts`.
- **RPCs & Guards**: `accept_guardian_invite`, `create_guardian_invite`, `revoke_guardian_link`, `update_guardian_priority`, `acknowledge_incident`, `resolve_incident`, `submit_incident_location`, `transition_journey`, `queue_incident_alerts`, `process_missed_journeys`, `process_mock_alert_deliveries`, `delete_expired_incident_locations`, plus insert guard triggers.
- **Contracts & Tokens**: [packages/contracts/openapi.yaml](packages/contracts/openapi.yaml) (`0.1.0-mvp`), [packages/design-tokens/tokens.json](packages/design-tokens/tokens.json) (`calmGuardian` light & `midnightShield` dark palettes).

---

## 3. Repository File Inventory

```text
SHEild-AI-1/
├── README.md, architecture.md, design.md, folder-structure.md
├── assets/                          # Shared Expo icons & imagery
├── docs/
│   ├── OFFLINE_MAP_QA_REPORT.md     # Offline map & real-device QA checklist/report
│   ├── backend-runbook.md           # Backend operational runbook
│   └── mobile-testing.md            # Mobile testing instructions
├── packages/
│   ├── contracts/openapi.yaml       # OpenAPI 3.1.0 backend spec
│   └── design-tokens/tokens.json    # Shared dark/light UI color tokens
├── supabase/
│   ├── config.toml                  # Local Supabase CLI config
│   └── migrations/ (6 SQL files)    # Schema, RLS, RPCs, security hardening
├── backend/
│   ├── .env.example, requirements.txt, pyproject.toml, sheild_ai.db
│   ├── app/
│   │   ├── main.py                  # FastAPI app, middleware, router mounting
│   │   ├── core/ (config.py, security.py)
│   │   ├── db/supabase.py           # Supabase PostgREST client wrapper
│   │   ├── schemas/incident.py      # Pydantic request/response schemas
│   │   ├── services/alert_provider.py
│   │   └── api/v1/ (incidents, guardians, journeys, health, devices, locations, me)
│   └── tests/ (test_api, test_auth_security, test_contract_and_migrations, test_m2_incidents, test_m3_m4, test_m5_alerts, verify_real_auth)
├── guardian-web/
│   ├── package.json, tsconfig.json, vite.config.ts, index.html, .env.example
│   └── src/
│       ├── App.tsx, main.tsx, index.css
│       ├── services/api.ts
│       ├── pages/ (Overview, Incidents, IncidentDetail, Journeys, Contacts, Settings)
│       └── components/ (dashboard, feedback, navigation, ui, visualizations)
└── mobile/
    ├── app.json, eas.json, package.json, package-lock.json, tsconfig.json, .env.example
    ├── android/                     # Prebuilt Gradle native Android project (com.sheildai.mobile)
    ├── assets/                      # App icons, splash, siren.wav
    ├── app/
    │   ├── _layout.tsx              # Auth gate + global crypto polyfill
    │   ├── offline-maps.tsx         # Offline Map Manager screen
    │   ├── (auth)/ (_layout.tsx, sign-in.tsx)
    │   └── (tabs)/ (_layout.tsx, index.tsx, guardians.tsx, journey.tsx, triggers.tsx, incident.tsx, history.tsx)
    ├── src/
    │   ├── components/ (SafetyMap.tsx, EvidenceRecorderModal.tsx, LiveShareModal.tsx, ReportHazardModal.tsx, safety/*)
    │   ├── context/AuthContext.tsx
    │   ├── services/ (api.ts, auth.ts, supabase.ts, offline-map-manager.ts, offline-outbox.ts, safety-radar.ts, shake-detector.ts, voice-trigger.ts)
    │   ├── types/declarations.d.ts
    │   └── utils/uuid.ts
    └── tests/offline-map-and-safety.test.mjs
```

---

## 4. Build, EAS & Environment Configuration

* **EAS Project ID**: `9994bee5-eaa7-4bdd-8708-4ae46187fd50`
* **Android Package / App ID**: `com.sheildai.mobile` ([app.json](mobile/app.json))
* **EAS Profiles** ([eas.json](mobile/eas.json)):
  - `development`: `developmentClient: true`, `distribution: "internal"`, Android `apk`
  - `preview`: `distribution: "internal"`, Android `apk`
  - `production`: `autoIncrement: true`, Android `app-bundle`
* **Environment Variables** ([mobile/.env.example](mobile/.env.example)):
  - `EXPO_PUBLIC_API_URL`: Backend `/api/v1` base URL (set to your PC LAN IP e.g. `http://192.168.x.x:8000/api/v1` for physical devices; defaults to `10.0.2.2:8000` on Android).
  - `EXPO_PUBLIC_MAP_STYLE_URL` / `EXPO_PUBLIC_MAP_API_KEY`: Vector tile style & optional MapTiler key for zoom 12–15 offline caching.
  - Note: `mobile/.env` is not created yet in the workspace.

---

## 5. Recent Runtime Fixes & Verification Status

1. **UUID / `crypto.getRandomValues()` crash**: Fixed by adding `expo-crypto` (`~15.0.9`) + `react-native-get-random-values` (`~1.11.0`), loading polyfill in `_layout.tsx`, and switching SOS handlers to `generateSecureUUID()` with in-flight locks.
2. **MapLibre duplicate `MLRNCamera` view registration**: Fixed dual CommonJS/ESM evaluation in `SafetyMap.tsx` by switching from `require("@maplibre/maplibre-react-native")` to ESM imports and updating `<Marker lngLat={...}>`.
3. **Hanging API spinners on physical devices**: Fixed by wrapping `api.ts` calls in a 7s `fetchWithTimeout` (`AbortController`) and adding error + retry states in `journey.tsx` and `incident.tsx`.
4. **Verified Checks (mobile)**:
   - `npx tsc --noEmit`: Passed (0 errors)
   - `npm test`: **31 / 31 passing** across 15 suites in [offline-map-and-safety.test.mjs](mobile/tests/offline-map-and-safety.test.mjs)
   - *Pending*: Rebuild Android dev client with `mobile/.env` configured and verify on physical hardware.
