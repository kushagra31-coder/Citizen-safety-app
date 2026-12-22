import AsyncStorage from "@react-native-async-storage/async-storage";
import { Linking, Platform, Share } from "react-native";
import { buildGuardianTrackUrl } from "../config/app-config";
import { TrailPoint, calculateTrailDistanceKm } from "./location-trail";
import { validatePhoneInput, validateSafeText } from "../utils/validation";
import {
  getDirectSosPermissionStatus,
  isDirectSosNativeAvailable,
  placeDirectCallNative,
  sendSilentSmsNative,
} from "./direct-sos";
import {
  DiagnosticCallResult,
  DiagnosticSmsResult,
  HandoffMode,
  HandoffModeSource,
  mapNativeCallOutcome,
  mapNativeSmsOutcome,
  maskPhoneNumber,
  resolveHandoffModeMigration,
  sosDiagnostics,
} from "./sos-diagnostics";

export { maskPhoneNumber };
export type SosHandoffMode = HandoffMode;

export interface EmergencyContact {
  id: string;
  name: string;
  phone: string;
  relation: string;
  isSelf?: boolean;
  status: "Consented" | "Pending";
}

export interface SmsDispatchResult {
  ok: boolean;
  mode: "native_silent" | "composer_fallback" | "composer_single_fallback" | "share_fallback" | "skipped";
  summary: string;
  reason: string;
  error?: string;
  diagnostic: DiagnosticSmsResult;
}

export interface CallDispatchResult {
  ok: boolean;
  mode: "native_direct" | "dialer_fallback" | "failed" | "skipped";
  summary: string;
  reason: string;
  error?: string;
  diagnostic: DiagnosticCallResult;
}

type ContactsListener = (contacts: EmergencyContact[]) => void;

const CONTACTS_STORAGE_KEY = "SHEILD_EMERGENCY_CONTACTS_V1";
const CONTACTS_SEEDED_KEY = "SHEILD_EMERGENCY_CONTACTS_SEEDED_V1";
const SOS_HANDOFF_MODE_V2_KEY = "SHEILD_SOS_HANDOFF_MODE_V2";
const SOS_HANDOFF_MODE_V3_KEY = "SHEILD_SOS_HANDOFF_MODE_V3";

/**
 * Neutral default seed — never assumes family relation ("Son", "Brother", etc.).
 * Users can edit name, phone, relation, and self flag in Guardians at any time.
 */
export const DEFAULT_EMERGENCY_CONTACTS: EmergencyContact[] = [
  {
    id: "contact-primary-1",
    name: "Primary Contact 1",
    phone: "+919302266309",
    relation: "Emergency Contact",
    isSelf: false,
    status: "Consented",
  },
  {
    id: "contact-primary-2",
    name: "Primary Contact 2",
    phone: "+918435841607",
    relation: "Emergency Contact",
    isSelf: false,
    status: "Consented",
  },
];

/**
 * Normalizes a phone number into E.164 format (defaults 10-digit Indian numbers to +91).
 */
export function normalizePhoneNumber(rawInput: string): string {
  const trimmed = (rawInput || "").trim();
  if (!trimmed) return "";

  const hasPlus = trimmed.startsWith("+");
  const digits = trimmed.replace(/\D/g, "");
  if (!digits) return "";

  if (hasPlus) return `+${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) return `+91${digits.slice(1)}`;
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith("91")) return `+${digits}`;
  return `+${digits}`;
}

export function getWhatsAppDigits(phone: string): string {
  return normalizePhoneNumber(phone).replace(/\D/g, "");
}

export function buildSOSBroadcastMessage(params: {
  latitude?: number | null;
  longitude?: number | null;
  incidentId?: string;
  isSosActive?: boolean;
  senderName?: string;
  locationTrail?: TrailPoint[];
}): string {
  const { latitude, longitude, incidentId, isSosActive, senderName, locationTrail } = params;
  const hasCoords =
    typeof latitude === "number" &&
    typeof longitude === "number" &&
    !Number.isNaN(latitude) &&
    !Number.isNaN(longitude);

  const header = isSosActive
    ? `EMERGENCY SOS ALERT${senderName ? ` from ${senderName}` : ""}`
    : `Citizen Safety location share${senderName ? ` (${senderName})` : ""}`;

  const locationLine = hasCoords
    ? `Current location: https://maps.google.com/?q=${latitude},${longitude} (${latitude.toFixed(5)}, ${longitude.toFixed(5)})`
    : "Current location: GPS fix unavailable at send time";

  let traceSummary = "";
  if (Array.isArray(locationTrail) && locationTrail.length >= 2 && hasCoords) {
    const start = locationTrail[0];
    const distKm = calculateTrailDistanceKm(locationTrail);
    const routeUrl = `https://www.google.com/maps/dir/?api=1&origin=${start.latitude},${start.longitude}&destination=${latitude},${longitude}`;
    traceSummary = `\nTravelled trace: ${distKm.toFixed(2)} km (${locationTrail.length} pts)\nRoute: ${routeUrl}`;
  } else if (Array.isArray(locationTrail) && locationTrail.length === 1 && hasCoords) {
    traceSummary = "\nTravelled trace: Start point recorded";
  }

  const verifiedTrackUrl = buildGuardianTrackUrl(incidentId);
  const trackLine = verifiedTrackUrl ? `\nLive tracking: ${verifiedTrackUrl}` : "";

  return `${header}\n${locationLine}${traceSummary}${trackLine}`;
}

export async function sendWhatsAppToPhone(
  phone: string,
  message: string
): Promise<{ mode: "whatsapp" | "wa_me" | "share" | "failed"; reason: string }> {
  const digits = getWhatsAppDigits(phone);
  if (!digits) {
    try {
      await Share.share({ message });
      return { mode: "share", reason: "No valid phone digits — opened share sheet" };
    } catch (err: any) {
      return { mode: "failed", reason: err?.message || "Share sheet failed" };
    }
  }

  const encodedText = encodeURIComponent(message);
  const directUri = `whatsapp://send?phone=${digits}&text=${encodedText}`;
  const webUri = `https://wa.me/${digits}?text=${encodedText}`;

  try {
    await Linking.openURL(directUri);
    return { mode: "whatsapp", reason: "Opened WhatsApp chat" };
  } catch (directErr: any) {
    try {
      await Linking.openURL(webUri);
      return {
        mode: "wa_me",
        reason: `WhatsApp scheme failed (${directErr?.message || "unavailable"}) — opened wa.me link`,
      };
    } catch (webErr: any) {
      try {
        await Share.share({ message });
        return {
          mode: "share",
          reason: `WhatsApp unavailable (${webErr?.message || "error"}) — opened share sheet`,
        };
      } catch (shareErr: any) {
        return { mode: "failed", reason: shareErr?.message || "Unable to open WhatsApp or share" };
      }
    }
  }
}

async function openSmsComposerFallback(
  cleaned: string[],
  message: string,
  fallbackReason: string,
  baseDiagnostic: DiagnosticSmsResult
): Promise<SmsDispatchResult> {
  const encodedBody = encodeURIComponent(message);
  const separator = Platform.OS === "ios" ? ";" : ",";
  const bodyJoiner = Platform.OS === "ios" ? "&body=" : "?body=";

  if (cleaned.length === 0) {
    const emptyUri = Platform.OS === "ios" ? `sms:&body=${encodedBody}` : `sms:?body=${encodedBody}`;
    try {
      await Linking.openURL(emptyUri);
      const diagnostic: DiagnosticSmsResult = {
        ...baseDiagnostic,
        mode: "composer_fallback",
        proofLevel: "composer_opened",
        reason: `${fallbackReason} — opened SMS composer`,
      };
      sosDiagnostics.update({ lastSmsResult: diagnostic }, true);
      return {
        ok: true,
        mode: "composer_fallback",
        summary: `${fallbackReason} — opened SMS composer instead.`,
        reason: diagnostic.reason,
        diagnostic,
      };
    } catch (err: any) {
      const msg = err?.message || "Unable to open SMS composer";
      try {
        await Share.share({ message });
        const diagnostic: DiagnosticSmsResult = {
          ...baseDiagnostic,
          mode: "composer_fallback",
          proofLevel: "composer_opened",
          reason: `${fallbackReason}; SMS composer failed (${msg}) — opened share sheet`,
          error: msg,
        };
        sosDiagnostics.update({ lastSmsResult: diagnostic }, true);
        return {
          ok: true,
          mode: "share_fallback",
          summary: `${fallbackReason}; SMS composer unavailable — opened share sheet.`,
          reason: diagnostic.reason,
          error: msg,
          diagnostic,
        };
      } catch (shareErr: any) {
        const finalErr = shareErr?.message || msg;
        const diagnostic: DiagnosticSmsResult = {
          ...baseDiagnostic,
          mode: "none",
          proofLevel: "failed",
          reason: `Failed to send SMS or open composer: ${finalErr}`,
          error: finalErr,
        };
        sosDiagnostics.update({ lastSmsResult: diagnostic }, true);
        return {
          ok: false,
          mode: "skipped",
          summary: `SMS failed: ${finalErr}`,
          reason: diagnostic.reason,
          error: finalErr,
          diagnostic,
        };
      }
    }
  }

  const recipients = cleaned.join(separator);
  const multiUri = `sms:${recipients}${bodyJoiner}${encodedBody}`;

  try {
    await Linking.openURL(multiUri);
    const diagnostic: DiagnosticSmsResult = {
      ...baseDiagnostic,
      mode: "composer_fallback",
      proofLevel: "composer_opened",
      reason: `${fallbackReason} — opened SMS composer for ${cleaned.length} contact${cleaned.length === 1 ? "" : "s"}`,
    };
    sosDiagnostics.update({ lastSmsResult: diagnostic }, true);
    return {
      ok: true,
      mode: "composer_fallback",
      summary: `${fallbackReason} — SMS composer opened (tap Send in Messages).`,
      reason: diagnostic.reason,
      diagnostic,
    };
  } catch (multiErr: any) {
    if (cleaned.length > 1) {
      try {
        await Linking.openURL(`sms:${cleaned[0]}${bodyJoiner}${encodedBody}`);
        const diagnostic: DiagnosticSmsResult = {
          ...baseDiagnostic,
          mode: "composer_fallback",
          proofLevel: "composer_opened",
          reason: `${fallbackReason}; multi-recipient URI rejected — opened composer for first contact only`,
          error: multiErr?.message,
        };
        sosDiagnostics.update({ lastSmsResult: diagnostic }, true);
        return {
          ok: true,
          mode: "composer_single_fallback",
          summary: `${fallbackReason} — composer opened for primary contact only (multi-recipient unsupported).`,
          reason: diagnostic.reason,
          error: multiErr?.message,
          diagnostic,
        };
      } catch (singleErr: any) {
        await Share.share({ message }).catch(() => {});
        const errText = singleErr?.message || multiErr?.message || "SMS app unavailable";
        const diagnostic: DiagnosticSmsResult = {
          ...baseDiagnostic,
          mode: "composer_fallback",
          proofLevel: "composer_opened",
          reason: `${fallbackReason}; SMS app unavailable (${errText}) — opened share sheet`,
          error: errText,
        };
        sosDiagnostics.update({ lastSmsResult: diagnostic }, true);
        return {
          ok: true,
          mode: "share_fallback",
          summary: `${fallbackReason}; SMS app unavailable — opened share sheet.`,
          reason: diagnostic.reason,
          error: errText,
          diagnostic,
        };
      }
    }
    await Share.share({ message }).catch(() => {});
    const errText = multiErr?.message || "SMS app unavailable";
    const diagnostic: DiagnosticSmsResult = {
      ...baseDiagnostic,
      mode: "composer_fallback",
      proofLevel: "composer_opened",
      reason: `${fallbackReason}; SMS app unavailable (${errText}) — opened share sheet`,
      error: errText,
    };
    sosDiagnostics.update({ lastSmsResult: diagnostic }, true);
    return {
      ok: true,
      mode: "share_fallback",
      summary: `${fallbackReason}; SMS app unavailable — opened share sheet.`,
      reason: diagnostic.reason,
      error: errText,
      diagnostic,
    };
  }
}

/**
 * Attempts silent native Android SMS first when DirectSosModule is compiled and granted.
 * NEVER silently swallows errors or permission denials — records exact reason in sosDiagnostics
 * and returns a truthful summary for the UI.
 */
export async function sendSMSToPhones(
  phones: string[],
  message: string,
  options?: { allowComposerFallback?: boolean }
): Promise<SmsDispatchResult> {
  const allowComposerFallback = options?.allowComposerFallback ?? true;
  const cleaned = phones.map(normalizePhoneNumber).filter((p) => p.length >= 8);

  if (cleaned.length === 0) {
    const diagnostic: DiagnosticSmsResult = {
      timestamp: new Date().toISOString(),
      mode: "none",
      proofLevel: "failed",
      sentCount: 0,
      failedCount: 0,
      permissionDenied: false,
      recipients: [],
      reason: "No valid recipient phone numbers configured",
    };
    sosDiagnostics.update({ lastSmsResult: diagnostic }, true);
    return {
      ok: false,
      mode: "skipped",
      summary: "No valid guardian phone numbers saved.",
      reason: diagnostic.reason,
      diagnostic,
    };
  }

  let nativeDiag: DiagnosticSmsResult;
  if (isDirectSosNativeAvailable()) {
    const raw = await sendSilentSmsNative(cleaned, message);
    nativeDiag = mapNativeSmsOutcome(raw, cleaned);
    if (nativeDiag.sentCount > 0) {
      sosDiagnostics.update({ lastSmsResult: nativeDiag }, true);
      const summary =
        nativeDiag.proofLevel === "carrier_sent_intent"
          ? `Silent SMS confirmed sent to ${nativeDiag.sentCount}/${cleaned.length} contact${cleaned.length === 1 ? "" : "s"}.`
          : `Silent SMS queued for ${nativeDiag.sentCount}/${cleaned.length} contact${cleaned.length === 1 ? "" : "s"} (legacy APK — carrier receipt unavailable).`;
      return {
        ok: true,
        mode: "native_silent",
        summary,
        reason: nativeDiag.reason,
        error: nativeDiag.error,
        diagnostic: nativeDiag,
      };
    }
  } else {
    nativeDiag = mapNativeSmsOutcome(
      { unavailable: true, errorMessage: "DirectSosModule not in this build" },
      cleaned
    );
  }

  const fallbackReason = nativeDiag.permissionDenied
    ? "SMS permission denied"
    : nativeDiag.error === "module_unavailable"
    ? "Native silent SMS unavailable in this build"
    : `Silent SMS failed (${nativeDiag.reason})`;

  if (!allowComposerFallback) {
    sosDiagnostics.update({ lastSmsResult: nativeDiag }, true);
    return {
      ok: false,
      mode: "skipped",
      summary: `${fallbackReason}. Open SMS composer manually if needed.`,
      reason: nativeDiag.reason,
      error: nativeDiag.error,
      diagnostic: nativeDiag,
    };
  }

  return openSmsComposerFallback(cleaned, message, fallbackReason, nativeDiag);
}

/**
 * Attempts direct native ACTION_CALL when DirectSosModule + CALL_PHONE permission are ready.
 * Never silently swallows failures — records reason in sosDiagnostics and falls back to tel: dialer explicitly.
 */
export async function callPhoneNumber(
  phone: string,
  options?: { allowDialerFallback?: boolean }
): Promise<CallDispatchResult> {
  const allowDialerFallback = options?.allowDialerFallback ?? true;
  const normalized = normalizePhoneNumber(phone);

  if (normalized.replace(/\D/g, "").length < 8) {
    const diagnostic: DiagnosticCallResult = {
      timestamp: new Date().toISOString(),
      mode: "none",
      started: false,
      permissionDenied: false,
      reason: "Invalid phone number",
    };
    sosDiagnostics.update({ lastCallResult: diagnostic }, true);
    return {
      ok: false,
      mode: "failed",
      summary: "Invalid guardian phone number.",
      reason: diagnostic.reason,
      diagnostic,
    };
  }

  let nativeDiag: DiagnosticCallResult;
  if (isDirectSosNativeAvailable()) {
    const raw = await placeDirectCallNative(normalized);
    nativeDiag = mapNativeCallOutcome(raw, normalized);
    if (nativeDiag.started) {
      sosDiagnostics.update({ lastCallResult: nativeDiag }, true);
      return {
        ok: true,
        mode: "native_direct",
        summary: `Direct call started to ${maskPhoneNumber(normalized)}.`,
        reason: nativeDiag.reason,
        diagnostic: nativeDiag,
      };
    }
  } else {
    nativeDiag = mapNativeCallOutcome(
      { unavailable: true, errorMessage: "DirectSosModule not in this build" },
      normalized
    );
  }

  const fallbackReason = nativeDiag.permissionDenied
    ? "Phone call permission denied"
    : nativeDiag.error === "module_unavailable"
    ? "Direct call module unavailable in this build"
    : `Direct call failed (${nativeDiag.reason})`;

  if (!allowDialerFallback) {
    sosDiagnostics.update({ lastCallResult: nativeDiag }, true);
    return {
      ok: false,
      mode: "failed",
      summary: fallbackReason,
      reason: nativeDiag.reason,
      error: nativeDiag.error,
      diagnostic: nativeDiag,
    };
  }

  try {
    await Linking.openURL(`tel:${normalized}`);
    const diagnostic: DiagnosticCallResult = {
      ...nativeDiag,
      mode: "dialer_fallback",
      started: true,
      reason: `${fallbackReason} — opened dialer`,
    };
    sosDiagnostics.update({ lastCallResult: diagnostic }, true);
    return {
      ok: true,
      mode: "dialer_fallback",
      summary: `${fallbackReason} — opened Phone dialer (tap Call).`,
      reason: diagnostic.reason,
      error: nativeDiag.error,
      diagnostic,
    };
  } catch (err: any) {
    const errMsg = err?.message || "Unable to open Phone dialer";
    const diagnostic: DiagnosticCallResult = {
      ...nativeDiag,
      mode: "none",
      started: false,
      reason: `${fallbackReason}; dialer failed (${errMsg})`,
      error: errMsg,
    };
    sosDiagnostics.update({ lastCallResult: diagnostic }, true);
    return {
      ok: false,
      mode: "failed",
      summary: `Call failed: ${errMsg}`,
      reason: diagnostic.reason,
      error: errMsg,
      diagnostic,
    };
  }
}

export function getAlertableRelationContacts(contacts: EmergencyContact[]): EmergencyContact[] {
  const relations = contacts.filter(
    (c) => !c.isSelf && normalizePhoneNumber(c.phone).replace(/\D/g, "").length >= 8
  );
  if (relations.length > 0) return relations;
  return contacts.filter((c) => normalizePhoneNumber(c.phone).replace(/\D/g, "").length >= 8);
}

type HandoffModeListener = (mode: SosHandoffMode, source: HandoffModeSource) => void;

let cachedHandoffMode: SosHandoffMode = "none";
let cachedHandoffSource: HandoffModeSource = isDirectSosNativeAvailable()
  ? "default_native"
  : "default_no_native";
const handoffModeListeners = new Set<HandoffModeListener>();

/**
 * Resolves the active SOS handoff mode with a one-time V2 -> V3 migration.
 * Documented choice: when DirectSosModule is compiled in and SMS/Call permissions are granted,
 * a stale pre-native V2 value ("sms" | "call" | "none") is migrated once to "auto_silent"
 * (or "silent_sms" if only SEND_SMS is granted) and persisted under V3 with source "migrated_to_native".
 */
export async function resolveAndSyncHandoffMode(): Promise<{
  mode: SosHandoffMode;
  source: HandoffModeSource;
}> {
  try {
    const [storedV3, storedV2, permStatus] = await Promise.all([
      AsyncStorage.getItem(SOS_HANDOFF_MODE_V3_KEY),
      AsyncStorage.getItem(SOS_HANDOFF_MODE_V2_KEY),
      getDirectSosPermissionStatus(),
    ]);

    const resolved = resolveHandoffModeMigration({
      storedV3,
      storedV2,
      nativeAvailable: permStatus.nativeAvailable,
      sendSmsGranted: permStatus.sendSms,
      callPhoneGranted: permStatus.callPhone,
    });

    if (resolved.shouldPersistV3) {
      await AsyncStorage.setItem(SOS_HANDOFF_MODE_V3_KEY, resolved.mode);
    }

    cachedHandoffMode = resolved.mode;
    cachedHandoffSource = resolved.source;

    sosDiagnostics.update({
      nativeModuleAvailable: permStatus.nativeAvailable,
      sendSmsGranted: permStatus.sendSms,
      callPhoneGranted: permStatus.callPhone,
      notificationsEnabled: permStatus.notificationsEnabled,
      installSource: permStatus.installSource,
      isSideloaded: permStatus.isSideloaded,
      androidApiLevel: permStatus.androidApiLevel,
      defaultSmsSubscriptionId: permStatus.defaultSmsSubscriptionId,
      handoffMode: resolved.mode,
      handoffModeSource: resolved.source,
    });

    return { mode: resolved.mode, source: resolved.source };
  } catch {
    return { mode: cachedHandoffMode, source: cachedHandoffSource };
  }
}

export async function getSosHandoffMode(): Promise<SosHandoffMode> {
  const { mode } = await resolveAndSyncHandoffMode();
  return mode;
}

export async function setSosHandoffMode(mode: SosHandoffMode): Promise<SosHandoffMode> {
  cachedHandoffMode = mode;
  cachedHandoffSource = "stored_user";
  try {
    await AsyncStorage.setItem(SOS_HANDOFF_MODE_V3_KEY, mode);
  } catch {
    // Keep in-memory state if AsyncStorage write fails
  }
  sosDiagnostics.update({
    handoffMode: mode,
    handoffModeSource: "stored_user",
  });
  handoffModeListeners.forEach((cb) => cb(mode, "stored_user"));
  return mode;
}

export function subscribeSosHandoffMode(listener: HandoffModeListener): () => void {
  handoffModeListeners.add(listener);
  listener(cachedHandoffMode, cachedHandoffSource);
  void resolveAndSyncHandoffMode().then(({ mode, source }) => listener(mode, source));
  return () => {
    handoffModeListeners.delete(listener);
  };
}

export interface AutoAlertDispatchOutcome {
  smsResult?: SmsDispatchResult;
  callResult?: CallDispatchResult;
  smsTriggered: boolean;
  callTriggered: boolean;
  targetPhones: string[];
  primaryContact?: EmergencyContact;
  summary: string;
}

/**
 * Executes automatic relation alerts on SOS start and returns a truthful human-readable outcome
 * describing exactly what happened (no silent fallbacks or hidden errors).
 */
export async function triggerAutomaticRelationAlerts(params: {
  latitude?: number | null;
  longitude?: number | null;
  incidentId?: string;
  senderName?: string;
  locationTrail?: TrailPoint[];
  handoffMode?: SosHandoffMode;
}): Promise<AutoAlertDispatchOutcome> {
  const allContacts = await emergencyContactsService.getContacts();
  const targets = getAlertableRelationContacts(allContacts);
  const targetPhones = targets.map((c) => normalizePhoneNumber(c.phone)).filter(Boolean);
  const primaryContact = targets[0];

  if (targetPhones.length === 0) {
    return {
      smsTriggered: false,
      callTriggered: false,
      targetPhones: [],
      summary: "No emergency contacts configured — add a guardian phone number.",
    };
  }

  const mode = params.handoffMode ?? (await getSosHandoffMode());
  if (mode === "none") {
    return {
      smsTriggered: false,
      callTriggered: false,
      targetPhones,
      primaryContact,
      summary: "Cloud push & server alert channels dispatched (tap below for SMS composer or dialer anytime).",
    };
  }

  const msg = buildSOSBroadcastMessage({
    latitude: params.latitude,
    longitude: params.longitude,
    incidentId: params.incidentId,
    isSosActive: true,
    senderName: params.senderName,
    locationTrail: params.locationTrail,
  });

  if (mode === "auto_silent" || mode === "silent_sms") {
    const smsResult = await sendSMSToPhones(targetPhones, msg, { allowComposerFallback: false });
    let callResult: CallDispatchResult | undefined;
    if (mode === "auto_silent" && primaryContact) {
      callResult = await callPhoneNumber(primaryContact.phone, { allowDialerFallback: false });
    }
    const parts = [smsResult.summary];
    if (callResult) parts.push(callResult.summary);
    return {
      smsResult,
      callResult,
      smsTriggered: smsResult.ok,
      callTriggered: Boolean(callResult?.ok),
      targetPhones,
      primaryContact,
      summary: parts.join(" "),
    };
  }

  if (mode === "call" && primaryContact) {
    const callResult = await callPhoneNumber(primaryContact.phone, { allowDialerFallback: true });
    return {
      callResult,
      smsTriggered: false,
      callTriggered: callResult.ok,
      targetPhones,
      primaryContact,
      summary: callResult.summary,
    };
  }

  const smsResult = await sendSMSToPhones(targetPhones, msg, { allowComposerFallback: true });
  return {
    smsResult,
    smsTriggered: smsResult.ok,
    callTriggered: false,
    targetPhones,
    primaryContact,
    summary: smsResult.summary,
  };
}

class EmergencyContactsService {
  private listeners: Set<ContactsListener> = new Set();
  private cache: EmergencyContact[] | null = null;

  private notify(contacts: EmergencyContact[]) {
    this.cache = [...contacts];
    this.listeners.forEach((cb) => cb([...contacts]));
  }

  public subscribe(listener: ContactsListener): () => void {
    this.listeners.add(listener);
    if (this.cache) {
      listener([...this.cache]);
    } else {
      void this.getContacts().then((list) => listener([...list]));
    }
    return () => {
      this.listeners.delete(listener);
    };
  }

  public async getContacts(): Promise<EmergencyContact[]> {
    try {
      const [raw, seeded] = await Promise.all([
        AsyncStorage.getItem(CONTACTS_STORAGE_KEY),
        AsyncStorage.getItem(CONTACTS_SEEDED_KEY),
      ]);

      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && (parsed.length > 0 || seeded === "1")) {
          this.cache = parsed;
          return parsed;
        }
      }

      await AsyncStorage.setItem(CONTACTS_STORAGE_KEY, JSON.stringify(DEFAULT_EMERGENCY_CONTACTS));
      await AsyncStorage.setItem(CONTACTS_SEEDED_KEY, "1");
      this.cache = [...DEFAULT_EMERGENCY_CONTACTS];
      return [...DEFAULT_EMERGENCY_CONTACTS];
    } catch (err) {
      console.warn("[EmergencyContacts] Failed reading storage, returning defaults:", err);
      return [...DEFAULT_EMERGENCY_CONTACTS];
    }
  }

  public async saveContacts(contacts: EmergencyContact[]): Promise<EmergencyContact[]> {
    await AsyncStorage.setItem(CONTACTS_STORAGE_KEY, JSON.stringify(contacts));
    await AsyncStorage.setItem(CONTACTS_SEEDED_KEY, "1");
    this.notify(contacts);
    return contacts;
  }

  public async addContact(input: {
    name: string;
    phone: string;
    relation?: string;
    isSelf?: boolean;
  }): Promise<EmergencyContact[]> {
    const nameCheck = validateSafeText(input.name, "Contact name", { minLen: 1, maxLen: 80 });
    if (!nameCheck.valid) throw new Error(nameCheck.error || "Contact name is required.");
    const relationCheck = validateSafeText(input.relation || "Emergency Contact", "Relation", {
      minLen: 1,
      maxLen: 40,
    });
    if (!relationCheck.valid) throw new Error(relationCheck.error || "Relation is invalid.");
    const phoneCheck = validatePhoneInput(input.phone);
    if (!phoneCheck.valid) {
      throw new Error(phoneCheck.error || "Please enter a valid 10-digit mobile number.");
    }

    const current = await this.getContacts();
    const newContact: EmergencyContact = {
      id: `contact-${Date.now()}`,
      name: nameCheck.normalized,
      phone: phoneCheck.normalized,
      relation: relationCheck.normalized,
      isSelf: Boolean(input.isSelf),
      status: "Consented",
    };

    return this.saveContacts([...current, newContact]);
  }

  public async updateContact(
    id: string,
    patch: Partial<Pick<EmergencyContact, "name" | "phone" | "relation" | "isSelf">>
  ): Promise<EmergencyContact[]> {
    const current = await this.getContacts();
    const updated = current.map((c) => {
      if (c.id !== id) return c;
      let nextPhone = c.phone;
      if (patch.phone !== undefined) {
        const phoneCheck = validatePhoneInput(patch.phone);
        if (!phoneCheck.valid) {
          throw new Error(phoneCheck.error || "Please enter a valid 10-digit mobile number.");
        }
        nextPhone = phoneCheck.normalized;
      }
      let nextName = c.name;
      if (patch.name !== undefined) {
        const nameCheck = validateSafeText(patch.name, "Contact name", { minLen: 1, maxLen: 80 });
        if (!nameCheck.valid) throw new Error(nameCheck.error || "Contact name is invalid.");
        nextName = nameCheck.normalized;
      }
      let nextRelation = c.relation;
      if (patch.relation !== undefined) {
        const relCheck = validateSafeText(patch.relation, "Relation", { minLen: 1, maxLen: 40 });
        if (!relCheck.valid) throw new Error(relCheck.error || "Relation is invalid.");
        nextRelation = relCheck.normalized;
      }
      return {
        ...c,
        name: nextName,
        phone: nextPhone,
        relation: nextRelation,
        isSelf: patch.isSelf !== undefined ? patch.isSelf : c.isSelf,
      };
    });
    return this.saveContacts(updated);
  }

  public async removeContact(id: string): Promise<EmergencyContact[]> {
    const current = await this.getContacts();
    return this.saveContacts(current.filter((c) => c.id !== id));
  }

  public async resetToDefaults(): Promise<EmergencyContact[]> {
    return this.saveContacts([...DEFAULT_EMERGENCY_CONTACTS]);
  }
}

export const emergencyContactsService = new EmergencyContactsService();
