import AsyncStorage from "@react-native-async-storage/async-storage";

export type HandoffMode = "auto_silent" | "silent_sms" | "none" | "call" | "sms";
export type HandoffModeSource =
  | "default_native"
  | "migrated_to_native"
  | "stored_user"
  | "default_no_native";

export interface SmsRecipientResult {
  recipient: string;
  status: "sent" | "failed" | "timeout" | "queued_unverified";
  resultCode: number;
  errorCode?: number;
  errorMessage?: string;
  partCount?: number;
  sentParts?: number;
  failedParts?: number;
  deliveryStatus?: string;
}

export interface DiagnosticSmsResult {
  timestamp: string;
  mode: "native_silent" | "composer_fallback" | "none";
  proofLevel: "carrier_sent_intent" | "queued_unverified" | "composer_opened" | "failed" | "skipped";
  sentCount: number;
  failedCount: number;
  permissionDenied: boolean;
  subscriptionId?: number;
  subscriptionSource?: string;
  timedOut?: boolean;
  recipients: SmsRecipientResult[];
  reason: string;
  error?: string;
}

export interface DiagnosticCallResult {
  timestamp: string;
  mode: "native_direct" | "dialer_fallback" | "none";
  started: boolean;
  permissionDenied: boolean;
  subscriptionSource?: string;
  reason: string;
  error?: string;
}

export interface DiagnosticBackendHealth {
  checkedAt: string;
  reachable: boolean;
  status: number;
  url: string;
  latencyMs?: number;
  message?: string;
  error?: string;
}

export interface DiagnosticPushStatus {
  status: "registered" | "skipped" | "denied" | "unavailable" | "failed" | "unknown";
  deviceId?: string;
  reason?: string;
  updatedAt?: string;
}

export interface BackendCapabilitiesSnapshot {
  checked: boolean;
  reachable: boolean;
  pushProvider: "mock" | "fcm" | "unknown";
  smsProvider: "mock" | "msg91" | "fast2sms" | "twilio" | "unknown";
  smsConfigured: boolean;
  checkedAt?: string;
}

export interface SosDiagnosticsSnapshot {
  nativeModuleAvailable: boolean;
  sendSmsGranted: boolean;
  callPhoneGranted: boolean;
  notificationsEnabled: boolean;
  installSource: string;
  isSideloaded: boolean;
  androidApiLevel: number;
  handsFreeBannerDismissed: boolean;
  defaultSmsSubscriptionId?: number;
  handoffMode: HandoffMode;
  handoffModeSource: HandoffModeSource;
  lastSmsResult: DiagnosticSmsResult | null;
  lastCallResult: DiagnosticCallResult | null;
  lastBackendHealth: DiagnosticBackendHealth | null;
  backendCapabilities: BackendCapabilitiesSnapshot;
  pushStatus: DiagnosticPushStatus;
  showDemoHazards: boolean;
  simulatedOffline: boolean;
  simulatedGpsOff: boolean;
}

type DiagnosticsListener = (snapshot: SosDiagnosticsSnapshot) => void;

const DIAGNOSTICS_STORAGE_KEY = "SHEILD_SOS_DIAGNOSTICS_V1";
const DEV_SIM_STORAGE_KEY = "SHEILD_DEV_SIM_FLAGS_V1";

/**
 * Pure helper: decides handoff mode & source during V2 -> V3 migration.
 * A stale pre-native stored value (sms/call/none) must not silently override auto_silent
 * when native DirectSosModule + permissions are available.
 */
export function resolveHandoffModeMigration(input: {
  storedV3: string | null;
  storedV2: string | null;
  nativeAvailable: boolean;
  sendSmsGranted: boolean;
  callPhoneGranted: boolean;
}): { mode: HandoffMode; source: HandoffModeSource; shouldPersistV3: boolean } {
  const validModes: HandoffMode[] = ["auto_silent", "silent_sms", "none", "call", "sms"];
  if (input.storedV3 && validModes.includes(input.storedV3 as HandoffMode)) {
    return {
      mode: input.storedV3 as HandoffMode,
      source: "stored_user",
      shouldPersistV3: false,
    };
  }

  if (input.nativeAvailable && (input.sendSmsGranted || input.callPhoneGranted)) {
    const stalePreNative =
      input.storedV2 === "sms" || input.storedV2 === "call" || input.storedV2 === "none";
    return {
      mode: input.callPhoneGranted ? "auto_silent" : "silent_sms",
      source: stalePreNative ? "migrated_to_native" : "default_native",
      shouldPersistV3: true,
    };
  }

  if (input.nativeAvailable) {
    return {
      mode: "none",
      source: "default_native",
      shouldPersistV3: false,
    };
  }

  return {
    mode: "none",
    source: "default_no_native",
    shouldPersistV3: false,
  };
}

/**
 * Pure helper: masks phone number for privacy on main screens (shows last 4 digits only).
 */
export function maskPhoneNumber(phone: string): string {
  const trimmed = (phone || "").trim();
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length <= 4) return trimmed || "••••";
  const last4 = digits.slice(-4);
  return `••••••${last4}`;
}

/**
 * Pure helper: normalizes raw native DirectSosModule.sendSilentSms output into truthful status.
 */
export function mapNativeSmsOutcome(raw: {
  sentCount?: number;
  failedCount?: number;
  permissionDenied?: boolean;
  subscriptionId?: number;
  subscriptionSource?: string;
  timedOut?: boolean;
  errorMessage?: string;
  recipients?: SmsRecipientResult[];
  unavailable?: boolean;
}, targetPhones: string[]): DiagnosticSmsResult {
  const timestamp = new Date().toISOString();

  if (raw.unavailable) {
    return {
      timestamp,
      mode: "none",
      proofLevel: "failed",
      sentCount: 0,
      failedCount: targetPhones.length,
      permissionDenied: false,
      recipients: [],
      reason: "Native DirectSosModule unavailable in this build",
      error: raw.errorMessage || "module_unavailable",
    };
  }

  if (raw.permissionDenied) {
    return {
      timestamp,
      mode: "none",
      proofLevel: "failed",
      sentCount: 0,
      failedCount: targetPhones.length,
      permissionDenied: true,
      subscriptionId: raw.subscriptionId,
      subscriptionSource: raw.subscriptionSource,
      recipients: Array.isArray(raw.recipients) ? raw.recipients : [],
      reason: "SEND_SMS permission denied",
      error: raw.errorMessage || "permission_denied",
    };
  }

  const hasPerRecipient = Array.isArray(raw.recipients) && raw.recipients.length > 0;
  const sentCount = Number(raw.sentCount ?? 0);
  const failedCount = Number(raw.failedCount ?? 0);

  if (hasPerRecipient) {
    const timedOut = Boolean(raw.timedOut);
    const reason =
      sentCount > 0 && failedCount === 0
        ? `Carrier confirmed sent to ${sentCount} recipient${sentCount === 1 ? "" : "s"}`
        : sentCount > 0
        ? `Carrier confirmed ${sentCount} sent, ${failedCount} failed${timedOut ? " (timeout)" : ""}`
        : timedOut
        ? "Timed out waiting for carrier SMS sent confirmation"
        : raw.errorMessage || "All SMS sends failed";
    return {
      timestamp,
      mode: "native_silent",
      proofLevel: sentCount > 0 ? "carrier_sent_intent" : "failed",
      sentCount,
      failedCount,
      permissionDenied: false,
      subscriptionId: raw.subscriptionId,
      subscriptionSource: raw.subscriptionSource,
      timedOut,
      recipients: raw.recipients!,
      reason,
      error: failedCount > 0 ? raw.errorMessage || raw.recipients!.find((r) => r.errorMessage)?.errorMessage : undefined,
    };
  }

  // Older APK binary without BroadcastReceiver per-recipient proofs
  const legacyRecipients: SmsRecipientResult[] = targetPhones.map((recipient, idx) => ({
    recipient,
    status: idx < sentCount ? "queued_unverified" : "failed",
    resultCode: -999,
    errorMessage: idx < sentCount ? "Legacy APK: sent intent unverified" : "Send failed",
  }));
  return {
    timestamp,
    mode: "native_silent",
    proofLevel: sentCount > 0 ? "queued_unverified" : "failed",
    sentCount,
    failedCount,
    permissionDenied: false,
    subscriptionId: raw.subscriptionId,
    subscriptionSource: raw.subscriptionSource,
    recipients: legacyRecipients,
    reason:
      sentCount > 0
        ? `Queued via SmsManager for ${sentCount} recipient${sentCount === 1 ? "" : "s"} (rebuild APK for carrier receipt proof)`
        : raw.errorMessage || "Native SMS returned 0 sent",
    error: sentCount === 0 ? raw.errorMessage || "zero_sent" : undefined,
  };
}

/**
 * Pure helper: normalizes raw native DirectSosModule.placeDirectCall output into truthful status.
 */
export function mapNativeCallOutcome(raw: {
  started?: boolean;
  permissionDenied?: boolean;
  subscriptionSource?: string;
  errorMessage?: string;
  unavailable?: boolean;
}, phone: string): DiagnosticCallResult {
  const timestamp = new Date().toISOString();
  if (raw.unavailable) {
    return {
      timestamp,
      mode: "none",
      started: false,
      permissionDenied: false,
      reason: "Native DirectSosModule unavailable in this build",
      error: raw.errorMessage || "module_unavailable",
    };
  }
  if (raw.permissionDenied) {
    return {
      timestamp,
      mode: "none",
      started: false,
      permissionDenied: true,
      reason: "CALL_PHONE permission denied",
      error: raw.errorMessage || "permission_denied",
    };
  }
  if (raw.started) {
    return {
      timestamp,
      mode: "native_direct",
      started: true,
      permissionDenied: false,
      subscriptionSource: raw.subscriptionSource,
      reason: `Direct ACTION_CALL launched for ${maskPhoneNumber(phone)}`,
    };
  }
  return {
    timestamp,
    mode: "none",
    started: false,
    permissionDenied: false,
    reason: raw.errorMessage || "Direct call failed to launch",
    error: raw.errorMessage || "call_failed",
  };
}

const DEFAULT_SNAPSHOT: SosDiagnosticsSnapshot = {
  nativeModuleAvailable: false,
  sendSmsGranted: false,
  callPhoneGranted: false,
  notificationsEnabled: true,
  installSource: "unknown",
  isSideloaded: false,
  androidApiLevel: 0,
  handsFreeBannerDismissed: false,
  handoffMode: "none",
  handoffModeSource: "default_no_native",
  lastSmsResult: null,
  lastCallResult: null,
  lastBackendHealth: null,
  backendCapabilities: {
    checked: false,
    reachable: false,
    pushProvider: "unknown",
    smsProvider: "unknown",
    smsConfigured: false,
  },
  pushStatus: { status: "unknown" },
  showDemoHazards: false,
  simulatedOffline: false,
  simulatedGpsOff: false,
};

class SosDiagnosticsService {
  private snapshot: SosDiagnosticsSnapshot = { ...DEFAULT_SNAPSHOT };
  private listeners: Set<DiagnosticsListener> = new Set();
  private loaded = false;

  private notify() {
    const copy = { ...this.snapshot };
    this.listeners.forEach((cb) => cb(copy));
  }

  private async persist() {
    try {
      await AsyncStorage.setItem(
        DIAGNOSTICS_STORAGE_KEY,
        JSON.stringify({
          lastSmsResult: this.snapshot.lastSmsResult,
          lastCallResult: this.snapshot.lastCallResult,
          lastBackendHealth: this.snapshot.lastBackendHealth,
          pushStatus: this.snapshot.pushStatus,
        })
      );
      await AsyncStorage.setItem(
        DEV_SIM_STORAGE_KEY,
        JSON.stringify({
          showDemoHazards: this.snapshot.showDemoHazards,
          simulatedOffline: this.snapshot.simulatedOffline,
          simulatedGpsOff: this.snapshot.simulatedGpsOff,
          handsFreeBannerDismissed: this.snapshot.handsFreeBannerDismissed,
        })
      );
    } catch {
      // Best-effort diagnostics persistence
    }
  }

  public async load(): Promise<SosDiagnosticsSnapshot> {
    if (this.loaded) return { ...this.snapshot };
    try {
      const [rawDiag, rawDev] = await Promise.all([
        AsyncStorage.getItem(DIAGNOSTICS_STORAGE_KEY),
        AsyncStorage.getItem(DEV_SIM_STORAGE_KEY),
      ]);
      if (rawDiag) {
        const parsed = JSON.parse(rawDiag);
        this.snapshot = {
          ...this.snapshot,
          lastSmsResult: parsed?.lastSmsResult ?? null,
          lastCallResult: parsed?.lastCallResult ?? null,
          lastBackendHealth: parsed?.lastBackendHealth ?? null,
          pushStatus: parsed?.pushStatus ?? { status: "unknown" },
        };
      }
      if (rawDev) {
        const parsed = JSON.parse(rawDev);
        this.snapshot = {
          ...this.snapshot,
          showDemoHazards: Boolean(parsed?.showDemoHazards),
          simulatedOffline: Boolean(parsed?.simulatedOffline),
          simulatedGpsOff: Boolean(parsed?.simulatedGpsOff),
          handsFreeBannerDismissed: Boolean(parsed?.handsFreeBannerDismissed),
        };
      }
    } catch {
      // Keep defaults on corrupted cache
    }
    this.loaded = true;
    return { ...this.snapshot };
  }

  public getSnapshot(): SosDiagnosticsSnapshot {
    return { ...this.snapshot };
  }

  public subscribe(listener: DiagnosticsListener): () => void {
    this.listeners.add(listener);
    listener({ ...this.snapshot });
    void this.load().then((snap) => listener(snap));
    return () => {
      this.listeners.delete(listener);
    };
  }

  public update(patch: Partial<SosDiagnosticsSnapshot>, persistChanges: boolean = false) {
    this.snapshot = { ...this.snapshot, ...patch };
    this.notify();
    if (persistChanges) {
      void this.persist();
    }
  }
}

export const sosDiagnostics = new SosDiagnosticsService();
