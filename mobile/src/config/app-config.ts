import { Platform } from "react-native";

/**
 * Single source of truth for app URLs, version labels, and feature flags.
 * Never hard-code unverified tracking domains or developer-only defaults in screens.
 */
export const APP_VERSION = "1.0.0";
export const APP_RUNTIME_VERSION = "1.1.0";

export const API_BASE_URL: string = (() => {
  const envUrl = process.env.EXPO_PUBLIC_API_URL?.trim();
  if (envUrl) return envUrl.replace(/\/+$/, "");
  return Platform.OS === "android"
    ? "http://10.0.2.2:8000/api/v1"
    : "http://localhost:8000/api/v1";
})();

/**
 * Set EXPO_PUBLIC_GUARDIAN_WEB_URL only when a verified guardian-web deployment URL exists.
 * When empty, SOS messages send exact coordinates + Google Maps link only (no dead URLs).
 */
export const GUARDIAN_WEB_BASE_URL: string =
  process.env.EXPO_PUBLIC_GUARDIAN_WEB_URL?.trim().replace(/\/+$/, "") || "";

export function buildGuardianTrackUrl(incidentId?: string): string | null {
  if (!GUARDIAN_WEB_BASE_URL || !incidentId) return null;
  return `${GUARDIAN_WEB_BASE_URL}/track/${encodeURIComponent(incidentId)}`;
}

export const ENABLE_DEMO_HAZARDS_DEFAULT = false;
export const EMERGENCY_DIAL_NUMBER = "112";
