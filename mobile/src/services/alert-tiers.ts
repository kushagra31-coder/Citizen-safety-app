import type { SosDiagnosticsSnapshot } from "./sos-diagnostics";

export type TierState = "active" | "ready" | "off" | "mock" | "unavailable";

export interface AlertTierStatus {
  id: "tier0_push" | "tier1_server_sms" | "tier2_composer" | "tier3_hands_free";
  tierLabel: string;
  title: string;
  state: TierState;
  badgeText: string;
  detail: string;
}

export interface AlertTiersEvaluation {
  tiers: AlertTierStatus[];
  statusSummaryLine: string;
  hasAnyEmergencyPath: boolean;
  canReceivePushOrServerAlerts: boolean;
  handsFreeReady: boolean;
  needsHandsFreeSetup: boolean;
  notificationsBlocked: boolean;
  isSideloaded: boolean;
  restrictedSettingsLikely: boolean;
}

export interface AlertTiersInput {
  isAuthenticated: boolean;
  isDemoSession: boolean;
  simulatedOffline: boolean;
  pushStatus: SosDiagnosticsSnapshot["pushStatus"]["status"];
  backendCapabilities?: {
    checked: boolean;
    reachable: boolean;
    pushProvider: "mock" | "fcm" | "unknown";
    smsProvider: "mock" | "msg91" | "fast2sms" | "twilio" | "unknown";
    smsConfigured: boolean;
  };
  nativeModuleAvailable: boolean;
  sendSmsGranted: boolean;
  callPhoneGranted: boolean;
  notificationsEnabled: boolean;
  isSideloaded: boolean;
  androidApiLevel?: number;
  hasContacts: boolean;
}

export function requiresRestrictedSettingsSteps(
  isSideloaded: boolean,
  androidApiLevel?: number
): boolean {
  if (!isSideloaded) return false;
  // Android 13 (API 33) introduced Restricted Settings for sideloaded APKs.
  if (typeof androidApiLevel === "number" && androidApiLevel > 0 && androidApiLevel < 33) {
    return false;
  }
  return true;
}

/**
 * Pure evaluator for Citizen Safety's 4-tier emergency delivery model.
 * The app is always useful even with zero sensitive Android permissions (Tier 0/1/2),
 * and Tier 3 (native silent SMS + direct call) is strictly optional.
 */
export function evaluateAlertTiers(input: AlertTiersInput): AlertTiersEvaluation {
  const onlineSession = input.isAuthenticated && !input.isDemoSession && !input.simulatedOffline;
  const cap = input.backendCapabilities;

  // Tier 0: FCM push + backend incident + guardian acknowledgement
  let tier0State: TierState = "off";
  let tier0Badge = "Push off";
  let tier0Detail = "Sign in with a verified account to enable cloud SOS and guardian acknowledgement.";

  if (input.isDemoSession) {
    tier0State = "off";
    tier0Badge = "Push off (demo)";
    tier0Detail = "Demo sessions run locally only — sign in to use backend incidents and FCM push.";
  } else if (input.simulatedOffline) {
    tier0State = "ready";
    tier0Badge = "Push queued";
    tier0Detail = "Offline — SOS queues locally and sends push automatically once online.";
  } else if (onlineSession) {
    if (cap?.checked && !cap.reachable) {
      tier0State = "unavailable";
      tier0Badge = "Push offline";
      tier0Detail = "Backend unreachable — SOS queues locally for automatic retry.";
    } else if (cap?.pushProvider === "mock") {
      tier0State = "mock";
      tier0Badge = "Push mock";
      tier0Detail = "Cloud incidents save, but backend push provider is in mock mode.";
    } else if (input.pushStatus === "registered" || cap?.pushProvider === "fcm") {
      tier0State = "active";
      tier0Badge = "Push on";
      tier0Detail = "Cloud SOS + FCM push to linked guardians is active (no SMS permission needed).";
    } else {
      tier0State = "ready";
      tier0Badge = "Push ready";
      tier0Detail = "Cloud incidents active; verifying device notification channel.";
    }
  }

  // Tier 1: Server-side SMS (backend provider behind abstraction; zero phone SEND_SMS needed)
  let tier1State: TierState = "off";
  let tier1Badge = "Server SMS off";
  let tier1Detail = "Needs internet and a configured backend SMS provider (MSG91 / Fast2SMS / Twilio).";

  if (!onlineSession) {
    tier1State = "off";
    tier1Badge = "Server SMS off";
    tier1Detail = input.isDemoSession
      ? "Disabled in local demo mode."
      : "Requires internet connectivity and verified account.";
  } else if (cap?.checked && cap.reachable) {
    if (cap.smsProvider !== "mock" && cap.smsProvider !== "unknown" && cap.smsConfigured) {
      tier1State = "active";
      tier1Badge = "Server SMS on";
      tier1Detail = `Backend sends guardian SMS via ${cap.smsProvider.toUpperCase()} without Android SEND_SMS.`;
    } else if (cap.smsProvider === "mock") {
      tier1State = "mock";
      tier1Badge = "Server SMS mock";
      tier1Detail = "Backend SMS adapter is in mock mode (no live carrier charges).";
    } else {
      tier1State = "off";
      tier1Badge = "Server SMS off";
      tier1Detail = "Backend SMS credentials are not configured on Render.";
    }
  }

  // Tier 2: Composer & dialer fallback (no dangerous permissions required)
  const tier2State: TierState = input.hasContacts ? "ready" : "off";
  const tier2Badge = input.hasContacts ? "Composer ready" : "Add contacts";
  const tier2Detail = input.hasContacts
    ? "Always works offline via Android SMS composer and 112/guardian dialer (tap to confirm)."
    : "Save a contact number in Guardians to use offline SMS composer and dialer alerts.";

  // Tier 3: Optional native DirectSosModule (SEND_SMS + CALL_PHONE)
  const restrictedLikely = requiresRestrictedSettingsSteps(
    input.isSideloaded,
    input.androidApiLevel
  );
  let tier3State: TierState = "off";
  let tier3Badge = "Silent SMS off";
  let tier3Detail = "Optional hands-free mode: sends background SMS without opening Messages.";

  if (!input.nativeModuleAvailable) {
    tier3State = "unavailable";
    tier3Badge = "Silent SMS off";
    tier3Detail = "Native silent-SMS module unavailable on this platform or Play-safe build.";
  } else if (input.sendSmsGranted && input.callPhoneGranted) {
    tier3State = "active";
    tier3Badge = "Silent SMS on";
    tier3Detail = "Hands-free silent SMS + direct guardian call are enabled.";
  } else if (input.sendSmsGranted) {
    tier3State = "ready";
    tier3Badge = "Silent SMS on";
    tier3Detail = "Silent SMS enabled; direct auto-call off (uses dialer).";
  } else {
    tier3State = "off";
    tier3Badge = "Silent SMS off";
    tier3Detail = restrictedLikely
      ? "Optional on sideloaded APKs (guided Restricted Settings walkthrough available)."
      : "Optional — enable only if you want hands-free background SMS/calling.";
  }

  const tiers: AlertTierStatus[] = [
    {
      id: "tier0_push",
      tierLabel: "Tier 0",
      title: "Cloud push & guardian ack",
      state: tier0State,
      badgeText: tier0Badge,
      detail: tier0Detail,
    },
    {
      id: "tier1_server_sms",
      tierLabel: "Tier 1",
      title: "Server-side guardian SMS",
      state: tier1State,
      badgeText: tier1Badge,
      detail: tier1Detail,
    },
    {
      id: "tier2_composer",
      tierLabel: "Tier 2",
      title: "Offline SMS composer & dialer",
      state: tier2State,
      badgeText: tier2Badge,
      detail: tier2Detail,
    },
    {
      id: "tier3_hands_free",
      tierLabel: "Tier 3 (optional)",
      title: "Hands-free native SMS & call",
      state: tier3State,
      badgeText: tier3Badge,
      detail: tier3Detail,
    },
  ];

  const statusSummaryLine = `${tier0Badge} · ${tier1Badge} · ${tier3Badge}`;
  const canReceivePushOrServerAlerts =
    tier0State === "active" || tier0State === "ready" || tier1State === "active";
  const handsFreeReady = input.nativeModuleAvailable && input.sendSmsGranted;
  const needsHandsFreeSetup = input.nativeModuleAvailable && !input.sendSmsGranted;

  return {
    tiers,
    statusSummaryLine,
    hasAnyEmergencyPath: true,
    canReceivePushOrServerAlerts,
    handsFreeReady,
    needsHandsFreeSetup,
    notificationsBlocked: !input.notificationsEnabled,
    isSideloaded: input.isSideloaded,
    restrictedSettingsLikely: restrictedLikely,
  };
}
