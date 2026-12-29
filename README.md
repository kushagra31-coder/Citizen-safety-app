# Citizen Safety (SHEild-AI)

Emergency SOS, Safe Journey tracking, and guardian alert platform built with **Expo SDK 54 (React Native / TypeScript)**, **FastAPI**, **Supabase (PostgreSQL + RLS)**, **MapLibre**, and **Firebase Cloud Messaging (FCM)**.

Read [ORCHESTRATOR.md](./ORCHESTRATOR.md) and [AGENTS.md](./AGENTS.md) before modifying code.

---

## Alert Delivery Tiers (Zero-Permission First)

Citizen Safety is usable immediately after install with **zero sensitive Android SMS/Call permissions**:

- **Tier 0 (Default, no special permissions):** Backend incident record + FCM push notifications to linked guardians + guardian acknowledgement timeline.
- **Tier 1 (Server-side SMS):** Backend SMS dispatch via configurable adapter (`MockSmsProvider` default; `Fast2SMS`, `MSG91`, or `Twilio` configured only via Render env vars — zero API keys in mobile).
- **Tier 2 (Offline fallback, no SMS permission):** In-app SMS composer (`sms:`), guardian dialer (`tel:`), and one-tap **Call 112 (opens dialer)** shortcut.
- **Tier 3 (Optional Hands-Free mode):** Native [`DirectSosModule.kt`](./mobile/android/app/src/main/java/com/sheildai/mobile/DirectSosModule.kt) background `SmsManager` + direct `ACTION_CALL` with carrier receipts, enabled only if the user completes the guided **Hands-Free Wizard**.

---

## Installing Citizen Safety on Android

### Option 1: Google Play Testing Track *(Recommended)*
- Installing from the **Google Play Internal / Closed Testing link** avoids Android's sideload Play Protect warning and **Restricted Settings** block because Android trusts Play Store installs (`com.android.vending`).
- See [docs/PLAY_STORE_RELEASE.md](./docs/PLAY_STORE_RELEASE.md) for Play Console setup, target API 36 planning, and permission declaration trade-offs.

### Option 2: Sideloading the Demo APK (GitHub Releases Only)
- **Permanent APK download (always the newest preview build):** https://github.com/kushagra31-coder/Citizen-safety-app/releases/latest/download/citizen-safety-preview.apk
- **Permanent SHA-256 checksum:** https://github.com/kushagra31-coder/Citizen-safety-app/releases/latest/download/citizen-safety-preview.apk.sha256
1. Download the APK **only** from the official **GitHub Releases** page of `kushagra31-coder/Citizen-safety-app` (or the verified EAS build page shared by the maintainers) and verify the published **SHA-256** checksum before installing.
2. **Play Protect warning:** Sideloaded builds that declare `SEND_SMS` may trigger a Google Play Protect prompt during install. Verify the APK source & SHA-256 first, and **always turn Google Play Protect back ON immediately after installing** — never leave Play Protect turned off permanently.
3. **Allow Restricted Settings (only needed for optional Tier 3 Hands-Free SMS/Calling on Android 13+):**
   - If you only use Cloud Push + Server SMS + Offline SMS Composer / 112 Dialer, skip this step completely.
   - To enable optional background silent SMS (or unblock notifications if Android muted them), open **Enable hands-free** inside the app to follow the guided steps:
     **Android Settings → Apps → Citizen Safety → `⋮` (top-right menu) → Allow restricted settings**, then return to the app and tap **"I've done it — check again"**.

---

## Development & Verification Commands

- **Mobile Typecheck:** `cd mobile && npm run typecheck`
- **Mobile Unit Tests:** `cd mobile && npm test`
- **Backend Tests:** `cd backend && python -m pytest -q`
- **Android Preview APK:** `cd mobile && eas build -p android --profile preview`

See also: [architecture.md](./architecture.md), [design.md](./design.md), [docs/backend-runbook.md](./docs/backend-runbook.md), [docs/mobile-testing.md](./docs/mobile-testing.md), and [docs/PLAY_STORE_RELEASE.md](./docs/PLAY_STORE_RELEASE.md).
