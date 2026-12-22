# Google Play Store & Sideload Release Plan — Citizen Safety (SHEild-AI)

*Policy & pricing facts verified against official Google documentation and Indian SMS provider pages on **2026-12-23**. Re-check Google Play Console announcements before production submission.*

---

## 1. Why distribution solves what code cannot

During real-device testing on Android 13+ (22–23 Dec 2026), installing our preview APK directly triggered two OS-level protections:
1. **Google Play Protect sideload warning/block:** Android flags APKs installed outside an official app store when they declare sensitive permissions (`SEND_SMS`, `CALL_PHONE`) ([Android Help — Use Google Play Protect](https://support.google.com/android/answer/2812853?hl=en)).
2. **Android Restricted Settings block:** Android 13+ blocks dangerous/sensitive permissions and notification access for sideloaded APKs until the user manually opens **Settings → Apps → Citizen Safety → ⋮ (More) → Allow restricted settings** ([Android Help — Learn about restricted settings](https://support.google.com/android/answer/12623953?hl=en)).

**Hard engineering constraint:** There is **no** supported code change that bypasses Restricted Settings or Play Protect warnings on a sideloaded APK declaring `SEND_SMS`. Workarounds such as Accessibility Service abuse, silent default-SMS-app role grabs (`ROLE_SMS`), or disguised permission dialogs violate Google Play Developer Program Policies and are forbidden in this project.

Distribution fixes this cleanly:
- **Google Play Store (including Internal Testing):** Installs via `com.android.vending`, so Android does **not** trigger the sideload Play Protect block or the Restricted Settings lock.
- **Tiered Alert Architecture in app/backend:** Tier 0 (FCM push + guardian acknowledgement), Tier 1 (server-side SMS via backend provider), and Tier 2 (standard `sms:` / `tel:` composer/dialer fallback + `tel:112`) work with **zero** sensitive Android permissions. Tier 3 (`SEND_SMS` + `CALL_PHONE`) is strictly optional.

---

## 2. Official Google Play requirements (checked 2026-12-23)

| Requirement | Current Rule | Source (Google Official) |
|---|---|---|
| Developer account fee | **US$25 one-time** registration fee (Visa/Mastercard/Amex/Discover; prepaid cards not accepted; non-refundable on failed ID check) + government ID & Play Console mobile device verification for personal accounts | [Get started with Play Console (`answer/6112435`)](https://support.google.com/googleplay/android-developer/answer/6112435?hl=en) |
| Target API level | Starting **31 August 2026**, **new apps and updates** must target **Android 16 (API level 36)** or higher (extension possible until 1 November 2026). **Codebase gap noted:** [`ExpoRootProjectPlugin.kt`](../mobile/node_modules/expo-modules-autolinking/android/expo-gradle-plugin/src/main/kotlin/expo/modules/plugin/ExpoRootProjectPlugin.kt) currently defaults `targetSdkVersion` to `35` unless overridden to `36` via `expo-build-properties` / `gradle.properties`. | [Target API level requirements (`answer/11926878`)](https://support.google.com/googleplay/android-developer/answer/11926878?hl=en) & [Android Developers Target SDK guide](https://developer.android.com/google/play/requirements/target-sdk) |
| Personal account Production gate | Personal accounts created after Nov 13, 2023 must run a **Closed Test with at least 12 testers continuously opted in for 14 consecutive days** before applying for Production access | [App testing requirements (`answer/14151465`)](https://support.google.com/googleplay/android-developer/answer/14151465?hl=en) |
| Internal testing track | Supports **up to 100 testers** by email, builds go live rapidly without completing full store setup, and apps exclusively on Internal Testing are **exempt from the Data safety section** | [Set up an open, closed, or internal test (`answer/9845334`)](https://support.google.com/googleplay/android-developer/answer/9845334?hl=en) |
| SMS / Call Log permissions policy | Apps that are not the default SMS/Phone/Assistant handler cannot declare SMS/Call Log permissions unless approved via the **Permissions Declaration Form** under an allowed exception | [Use of SMS or Call Log permission groups (`answer/10208820`)](https://support.google.com/googleplay/android-developer/answer/10208820) & [Declare permissions (`answer/9214102`)](https://support.google.com/googleplay/android-developer/answer/9214102?hl=en) |
| Data safety & Privacy Policy | Mandatory for Closed, Open, and Production releases; public HTTPS Privacy Policy URL required in **App content** + **Store listing**; accounts require both in-app and web deletion links | [Data safety requirements (`answer/10787469`)](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en) |

---

## 3. Fast path for team & viva/faculty demos: Internal Testing Track

For teammates, project mentors, and viva reviewers (`ma'am`), **Internal Testing** is the cleanest distribution method:
1. Pay the one-time **US$25** Play Console registration fee on an account (team lead / college-approved personal account) and complete identity + Android device verification.
2. Bump `targetSdkVersion` to **36** (Android 16) in `mobile/` before building the `.aab`.
3. Build an Android App Bundle (`.aab`) with remote EAS signing (`cd mobile && eas build -p android --profile production`).
4. In Play Console: **Testing → Internal testing → Testers → Create email list** (up to 100 Google account emails: teammates, guide, examiners, test devices).
5. Upload the `.aab`, roll out the Internal Testing release, and copy the **Play Opt-In URL**.
6. Wait the initial propagation window (first-time test links can take several hours; subsequent builds arrive quickly). Testers tap the link → **Download it on Google Play** → Android records `com.android.vending` as installer, eliminating sideload Play Protect & Restricted Settings friction.

*Caution from Google's Permissions policy ([`answer/9214102`](https://support.google.com/googleplay/android-developer/answer/9214102?hl=en)):* Even active Internal Testing `.aab` bundles trigger Play Console's **Permissions Declaration Form** alert if the `.aab` manifest still contains `SEND_SMS`. Decide Option 1 vs Option 2 (§4) **before** uploading to Internal Testing.

---

## 4. Critical decision: Play build with vs without `SEND_SMS` / `CALL_PHONE`

Because Citizen Safety now supports **Tier 0 (FCM Push)** and **Tier 1 (Server-Side SMS)**, the team must choose between two explicit distribution strategies (do not mix them accidentally):

### Option A — Submit Play `.aab` WITH `SEND_SMS` (+ Declaration Form)
- **What users get:** Full Tier 3 silent background SMS + `ACTION_CALL` from Google Play.
- **Play policy eligibility:** `"Physical safety/emergency alerts to send SMS"` is explicitly listed as an eligible exception for `SEND_SMS` (`answer/10208820`). (`CALL_PHONE` itself is not in the restricted Call Log permission group, whereas `READ_CALL_LOG`/`WRITE_CALL_LOG`/`PROCESS_OUTGOING_CALLS` are — Citizen Safety does **not** declare any Call Log permissions, as verified in `mobile/android/app/src/main/AndroidManifest.xml`).
- **Trade-offs & risks:**
  - Triggers **extended Play review (up to several weeks)** (`answer/9214102`). Urgent bugfix updates are also blocked until reviewed unless restricted permissions are removed.
  - Reviewers may reject if the app also works without `SEND_SMS` or if video proof/store disclosures are judged incomplete.
  - Requires maintaining an unlisted **YouTube/MP4 demo video**, live Privacy Policy HTTPS page, and dedicated review test account.

### Option B — Play-Safe `.aab` (strip `SEND_SMS` & `CALL_PHONE`) + Official Direct APK Flavor *(Recommended while testing/evaluating)*
- **What Play users get:** Tier 0 (FCM Push + guardian acknowledgement) + Tier 1 (Server-Side SMS via Render `SMS_PROVIDER` — works on any phone with internet and **zero** SMS permissions) + Tier 2 (`sms:` composer + `tel:` guardian dialer + `tel:112` when offline).
- **What Direct-APK users get:** Optional EAS `preview` / GitHub Release APK retains `DirectSosModule.kt` (`SEND_SMS` + `CALL_PHONE`) for demonstrations needing offline hands-free SMS, guided by our Restricted Settings wizard.
- **How to strip for Play builds cleanly:** Set `expo-build-properties` / `android.blockedPermissions: ["android.permission.SEND_SMS", "android.permission.CALL_PHONE"]` under a `play` EAS build profile (leaving `DirectSosModule.kt` safely returning `nativeModuleAvailable: true, sendSms: false` and our Tier UI showing `"Push on · Server SMS on · Silent SMS off"`).
- **Trade-offs:**
  - **Pros:** Standard Play review typically completes in hours/days rather than weeks (`answer/9214102`); near-zero rejection risk on SMS policy; works seamlessly for college demo/Internal Testing & Closed Testing.
  - **Cons:** Play Store build loses **offline** zero-tap silent SMS and auto-calling (offline users fall back to one-tap SMS composer / dialer); requires funding Tier-1 Server SMS credits once live.

**Project Owner Decision Needed:** Choose **Option A** (full `SEND_SMS` Play review with §5 declaration + video) or **Option B** (`blockedPermissions` on `play` EAS profile + Tier-1 Server SMS + GitHub Release APK for Tier 3).

---

## 5. Draft Permissions Declaration Form (for Option A)

Use this text if submitting an `.aab` that retains `android.permission.SEND_SMS`:

- **Declared Permission:** `android.permission.SEND_SMS` *(Note: Citizen Safety does not declare `READ_SMS`, `RECEIVE_SMS`, `WRITE_SMS`, `READ_CALL_LOG`, `WRITE_CALL_LOG`, or `PROCESS_OUTGOING_CALLS`.)*
- **Selected Core Functionality Exception Category:** `Physical safety / emergency alerts to send SMS`
- **Core Functionality Justification (pasteable summary):**
  > Citizen Safety (SHEild-AI) is a personal safety and emergency SOS application built for women, children, seniors, and lone commuters. Its primary purpose is alerting trusted pre-registered guardians during active physical danger (press-and-hold SOS, 3-axis panic shake trigger, missed Safe Journey check-in, or voice distress confirmation).
- **Why SMS composer intents (`sms:` / Share sheet) are insufficient:**
  > Standard `sms:` chooser intents suspend the app, switch to the external Messages app, and require manual taps on the "Send" button. A user experiencing physical assault, snatching, coercion, or hands-free shake/voice distress in a pocket or dark environment cannot safely unlock, confirm, and tap Send in another app, and Android users frequently lose connectivity where cloud push notifications cannot reach guardians. Background `SmsManager.sendMultipartTextMessage` transmission directly to the user's explicitly saved emergency contacts completes the emergency alert without leaving Citizen Safety or requiring post-trigger confirmation taps.
- **Data Handling & Policy Compliance:**
  > Citizen Safety **never reads, monitors, indexes, uploads, or stores inbox SMS messages or call logs** (`READ_SMS` and `READ_CALL_LOG` are not requested or present in the manifest). `SEND_SMS` is invoked solely when the user explicitly activates an SOS countdown/hold, shake/voice trigger, or taps the manual "Real SMS" test alert button with confirmation. Recipients are strictly user-saved contacts in local storage, and transmitted content is limited to an emergency header, GPS coordinates / Google Maps URL, and travelled distance if enabled.
- **Prominent Disclosure & Store Listing Text:**
  > Must explicitly mention inside the Google Play description: *"Optional Hands-Free Emergency SMS: If enabled by the user, Citizen Safety can use the SEND_SMS permission to automatically send SOS text alerts with your live GPS coordinates to your chosen emergency contacts without leaving the app during distress."*
- **Required Video Demonstration Checklist (unlisted YouTube MP4):**
  1. Launch Citizen Safety and sign in with test credentials provided to Play Reviewers.
  2. Open **Guardians** → show saved trusted contact + tap **"Enable hands-free"** wizard.
  3. Grant **SEND_SMS** via the system dialog (with in-app disclosure visible).
  4. Hold **SOS** for 1.5s (or trigger countdown), wait 3s → show alert firing inside Citizen Safety without opening Messages, and show the guardian handset receiving the real SMS + live location link.
  5. Open **Diagnostics** (long-press version footer) showing carrier `RESULT_OK` (`sent`) receipt.

---

## 6. Tier-1 Server SMS Provider Evaluation & Cost (India)

Configured in [render.yaml](../render.yaml) behind `ServerSmsProvider` ([`alert_provider.py`](../backend/app/services/alert_provider.py)), defaulting cleanly to `SMS_PROVIDER=mock`:

| Provider | Typical Rate (India) | Setup / DLT Requirement (TRAI India) | Notes |
|---|---|---|---|
| **Fast2SMS** (`SMS_PROVIDER=fast2sms`) | **₹0.11 – ₹0.25 / SMS** + 18% GST (`₹100` min recharge) | Requires **TRAI DLT entity registration** (~₹5,900/yr operator fee) + approved DLT Service-Implicit/Transactional template & sender ID ([Fast2SMS Transactional SMS Pricing](https://www.fast2sms.com/help/dlt-bulk-sms-pricing-with-api-access/)) | Lowest minimum recharge (`₹100`) and non-expiring wallet — best fit for student/minor-project testing & low-volume pilots |
| **MSG91** (`SMS_PROVIDER=msg91`) | **₹0.16 – ₹0.25 / SMS** + 18% GST (e.g. ₹1,250 for 5,000 SMS) | Requires **TRAI DLT entity + Flow template ID** ([MSG91 India Pricing](https://msg91.com/in/pricing/sms)) | Strong enterprise Flow v5 API + webhook delivery logs for scaled rollouts |
| **Twilio** (`SMS_PROVIDER=twilio`) | Significantly higher international per-segment USD rates + carrier registration | International sender / DLT sender ID requirements for India | Useful only if targeting non-India international numbers |
| **Mock** (`SMS_PROVIDER=mock`, default) | ₹0 (zero network calls) | None | Safe default in repo/CI; UI truthfully labels `Server SMS mock` |

*Cost control note:* Keep messages ≤ 160 GSM-7 characters (single SMS segment), cap recipients per SOS to the user's configured priority guardians, and store API keys strictly as `sync: false` Render secrets — **never** inside `mobile/`.

---

## 7. Data Safety Form, Privacy Policy & Closed Testing Checklist

### Closed Testing Gate (for Production rollout on Personal Accounts)
- Complete App Setup + Store Listing + Content Rating + Privacy Policy + Data Safety first.
- Create **Closed Testing** track → add ≥ 12 opted-in testers (Google accounts / Google Group) → confirm at least **12 remain continuously opted in for 14 days**.
- Prepare answers for Play Console's production readiness questionnaire (real bug fixes tested, feedback addressed during the 14 days).

### Data Safety Form Mapping
- **Encrypted in transit:** Yes (TLS 1.2+ to Supabase Auth, FastAPI on Render, OpenFreeMap/MapTiler).
- **Data deletion mechanism:** Must provide both an **in-app account/data deletion flow** and a **public web deletion request page** before Closed/Production review ([Data safety `answer/10787469`](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en)). *(Implementation gap: build a delete-account endpoint/UI before Production submission.)*
- **Data collected & purpose:**
  - *Location (Precise location):* App functionality (SOS live coordinates, Safe Journey tracking, hazard pins; `incident_locations` expire after 48 hours via DB retention policy).
  - *Personal info (Name, Email address, Phone number):* Account management & App functionality (auth identity + guardian alert identification).
  - *User contacts / Guardian links:* Stored explicitly by user input (not scraped from system Contacts list) for App functionality.
  - *App activity & Device IDs (FCM registration token):* Push alert routing to linked guardians (`public.devices`, revocable on sign-out).
  - *Audio / Camera (optional on-demand triggers):* Voice distress trigger & camera preview are not uploaded to servers by default (`EvidenceRecorderModal` is currently preview-only).
- **Shared with third parties:** No advertising/analytics SDKs. Push payloads transit Firebase Cloud Messaging; optional server SMS transits user's configured SMS gateway.

### Privacy Policy Outline (must be hosted at public HTTPS URL, non-PDF)
1. **Who operates the app:** Team Cache (G3), AITR Indore, contact email.
2. **What data is collected:** Email/name/phone (account), GPS coordinates (only during active SOS or toggled Live Sharing; 48-hour server retention), manually entered emergency contact numbers, FCM push tokens.
3. **Permissions transparency:** Explanation of Location, Microphone (optional voice trigger), Camera (optional viewfinder), Notifications, and optional SMS/Phone permissions (explicitly stating Citizen Safety never reads inbox SMS or call history).
4. **Data retention & deletion:** 48-hour retention for incident location points, guardian link revocation anytime, and instructions for full account/data deletion.

---

## 8. APK Signing & Safe Sideload Hygiene (GitHub Releases)

1. **Keystores & Secrets:** Keep release signing keystores exclusively inside **EAS Build credentials** or encrypted offline storage (`never` commit `.jks`, `.keystore`, `.env`, or Firebase service-account JSONs).
2. **Versioning:** Increment Android `versionCode` monotonically per release; update `runtimeVersion` whenever native Kotlin/Java dependencies or `AndroidManifest.xml` change.
3. **Official Sideload Channel (GitHub Releases only):**
   - Publish direct-install demo APKs solely as attached assets on **GitHub Releases** of `kushagra31-coder/Citizen-safety-app`.
   - Generate and publish the APK SHA-256 checksum alongside each release:
     ```powershell
     Get-FileHash .\citizen-safety-preview.apk -Algorithm SHA256
     ```
     ```bash
     sha256sum citizen-safety-preview.apk
     ```
4. **Play Protect & Restricted Settings User Guidance (also shown inside the app's Install & Safety Guide):**
   - Prefer the **Google Play Internal Testing link** whenever available.
   - If installing the demo APK directly: Android Play Protect may display an unknown-app / SMS-permission warning ([Play Protect Help `answer/2812853`](https://support.google.com/android/answer/2812853?hl=en)). Verify the file came from the official GitHub Releases URL + matches the published SHA-256.
   - **Never** leave Play Protect disabled permanently — if temporarily overridden during demo install, turn **Scan apps with Play Protect** back **ON** immediately afterwards.
   - After install, normal SOS features (Cloud Push, Server SMS, Offline Composer, and 112 Dialer) work right away; users who also want background silent SMS can follow the app's guided **Restricted Settings** wizard (`Settings → Apps → Citizen Safety → ⋮ → Allow restricted settings`).
