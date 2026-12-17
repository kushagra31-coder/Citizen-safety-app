import { Platform } from "react-native";
import { getAccessToken } from "./auth";

const getApiBaseUrl = (): string => {
  const envUrl = process.env.EXPO_PUBLIC_API_URL?.trim();
  if (envUrl) {
    return envUrl;
  }
  if (Platform.OS === "android") {
    console.warn(
      "[Citizen Safety API] Notice: EXPO_PUBLIC_API_URL is not configured. Defaulting to Android emulator alias (http://10.0.2.2:8000/api/v1). " +
      "If running on a physical Android device, requests to 10.0.2.2 will time out. Set EXPO_PUBLIC_API_URL in .env to your PC's LAN IP (e.g. http://192.168.x.x:8000/api/v1) or deployed backend URL."
    );
    return "http://10.0.2.2:8000/api/v1";
  }
  return "http://localhost:8000/api/v1";
};

const API_BASE_URL = getApiBaseUrl();

export const DEFAULT_REQUEST_TIMEOUT_MS = 25000;

/**
 * Fetch wrapper with AbortController timeout to prevent infinite UI loading hangs
 * on physical devices when network endpoints or localhost aliases are unreachable.
 */
export async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs: number = DEFAULT_REQUEST_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
    });
    return response;
  } catch (err: any) {
    if (err?.name === "AbortError" || err?.message?.includes("aborted")) {
      throw new Error(`Request timed out after ${timeoutMs}ms: ${url}`);
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function getAuthHeader(): Promise<Record<string, string>> {
  const token = await getAccessToken();
  if (token) {
    return { Authorization: `Bearer ${token}` };
  }
  return {};
}

export interface CreateIncidentPayload {
  client_event_id: string;
  trigger: "manual" | "shake" | "voice_keyword" | "missed_check_in" | "voice" | "journey_timeout" | "other";
  occurred_at: string;
  location?: {
    latitude: number;
    longitude: number;
    accuracy_m?: number;
    captured_at?: string;
  };
  share_location?: boolean;
}

export interface IncidentResponse {
  id: string;
  owner_id: string;
  client_event_id: string;
  trigger: string;
  status: "draft_local" | "pending_upload" | "active" | "acknowledged" | "resolved" | "expired";
  alert_status: "queued" | "provider_accepted" | "provider_failed" | "guardian_acknowledged";
  started_at: string;
  acknowledged_at?: string;
  resolved_at?: string;
  location?: {
    latitude: number;
    longitude: number;
    accuracy_m?: number;
  };
  acknowledgements?: Array<{
    guardian_id: string;
    guardian_name: string;
    note?: string;
    acknowledged_at: string;
  }>;
}

export async function createIncidentAPI(payload: CreateIncidentPayload): Promise<IncidentResponse | null> {
  try {
    const authHeader = await getAuthHeader();
    const res = await fetchWithTimeout(`${API_BASE_URL}/incidents`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": payload.client_event_id,
        ...authHeader
      },
      body: JSON.stringify(payload)
    });

    if (!res.ok) return null;
    return await res.json();
  } catch (err) {
    console.warn("[API] Network error posting incident:", err);
    return null;
  }
}

export async function fetchIncidentAPI(id: string): Promise<IncidentResponse | null> {
  try {
    const authHeader = await getAuthHeader();
    const res = await fetchWithTimeout(`${API_BASE_URL}/incidents/${id}`, {
      headers: { ...authHeader }
    });
    if (!res.ok) return null;
    return await res.json();
  } catch (err) {
    return null;
  }
}

export async function resolveIncidentAPI(id: string): Promise<boolean> {
  try {
    const authHeader = await getAuthHeader();
    const res = await fetchWithTimeout(`${API_BASE_URL}/incidents/${id}/resolve`, {
      method: "POST",
      headers: { ...authHeader }
    });
    return res.ok;
  } catch (err) {
    return false;
  }
}

export async function sendLocationAPI(incidentId: string, location: { latitude: number; longitude: number; accuracy_m?: number; captured_at?: string }) {
  try {
    const authHeader = await getAuthHeader();
    const bodyPayload = {
      latitude: location.latitude,
      longitude: location.longitude,
      accuracy_m: location.accuracy_m ?? 10.0,
      captured_at: location.captured_at || new Date().toISOString(),
    };
    await fetchWithTimeout(`${API_BASE_URL}/incidents/${incidentId}/location`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...authHeader
      },
      body: JSON.stringify(bodyPayload)
    }, 4000); // 4-second timeout for location pings
  } catch (err) {
    // Silent fail for background location polling
  }
}

export async function fetchGuardiansAPI() {
  try {
    const authHeader = await getAuthHeader();
    if (!authHeader.Authorization) return [];
    const res = await fetchWithTimeout(`${API_BASE_URL}/guardians`, {
      headers: { ...authHeader }
    });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : (Array.isArray(data?.items) ? data.items : []);
  } catch (err) {
    return [];
  }
}

export async function createGuardianInviteAPI(
  displayName: string = "Trusted Guardian",
  phoneNumber: string = "+919876543210",
  priority: number = 1
) {
  try {
    const authHeader = await getAuthHeader();
    if (!authHeader.Authorization) return null;
    const res = await fetchWithTimeout(`${API_BASE_URL}/guardians/invites`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...authHeader
      },
      body: JSON.stringify({
        display_name: displayName.trim() || "Trusted Guardian",
        phone_number: phoneNumber.trim() || "+919876543210",
        priority,
      })
    });
    if (!res.ok) return null;
    return await res.json();
  } catch (err) {
    return null;
  }
}

export async function acceptGuardianInviteAPI(token: string): Promise<{ ok: boolean; error?: string; data?: any }> {
  try {
    const authHeader = await getAuthHeader();
    if (!authHeader.Authorization) return { ok: false, error: "Sign in with a real account first." };
    const cleaned = token.trim().replace(/^https?:\/\/[^/]+\/invite\//i, "");
    const res = await fetchWithTimeout(`${API_BASE_URL}/guardians/accept`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...authHeader
      },
      body: JSON.stringify({ token: cleaned })
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: body?.detail || `Failed (${res.status})` };
    }
    return { ok: true, data: body };
  } catch {
    return { ok: false, error: "Network error contacting backend." };
  }
}

export async function createJourneyAPI(
  destination: string,
  etaMinutes: number,
  options?: {
    destination_lat?: number;
    destination_lon?: number;
    guardian_ids?: string[];
    client_event_id?: string;
  }
) {
  try {
    const authHeader = await getAuthHeader();
    if (!authHeader.Authorization) return null;
    const eta_at = new Date(Date.now() + Math.max(1, etaMinutes) * 60000).toISOString();
    const body: Record<string, any> = {
      destination_label: destination,
      eta_at,
    };
    if (typeof options?.destination_lat === "number" && typeof options?.destination_lon === "number") {
      body.destination_lat = options.destination_lat;
      body.destination_lon = options.destination_lon;
    }
    if (Array.isArray(options?.guardian_ids) && options.guardian_ids.length > 0) {
      body.guardian_ids = options.guardian_ids;
    }
    if (options?.client_event_id) {
      body.client_event_id = options.client_event_id;
    }
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...authHeader,
    };
    if (options?.client_event_id) {
      headers["Idempotency-Key"] = options.client_event_id;
    }
    const res = await fetchWithTimeout(`${API_BASE_URL}/journeys`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch (err) {
    return null;
  }
}

export async function fetchJourneysAPI() {
  try {
    const authHeader = await getAuthHeader();
    if (!authHeader.Authorization) return [];
    const res = await fetchWithTimeout(`${API_BASE_URL}/journeys`, {
      headers: { ...authHeader },
    });
    if (!res.ok) {
      throw new Error(`Backend returned ${res.status}`);
    }
    const data = await res.json();
    return Array.isArray(data) ? data : (Array.isArray(data?.items) ? data.items : []);
  } catch (err) {
    console.warn("[API] fetchJourneysAPI request failed:", err);
    throw err;
  }
}

export interface SafetyZonePayload {
  zone_kind?: "hazard" | "crowd_zone";
  report_type: "DARK_STREET" | "HARASSMENT" | "POLICE_BOOTH" | "SAFE_HAVEN" | "SUSPICIOUS_ACTIVITY" | "CROWD_ZONE";
  title: string;
  description?: string;
  latitude: number;
  longitude: number;
  radius_meters?: number;
  severity: "LOW" | "MEDIUM" | "HIGH" | "SAFE";
  safety_score?: number;
  density_level?: "HIGH" | "MODERATE" | "LOW_DESERTED";
}

export async function fetchSafetyZonesAPI(lat?: number, lon?: number, radiusM: number = 5000): Promise<any[]> {
  try {
    const authHeader = await getAuthHeader();
    if (!authHeader.Authorization) return [];
    const query =
      typeof lat === "number" && typeof lon === "number"
        ? `?lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lon))}&radius_m=${encodeURIComponent(String(radiusM))}`
        : "";
    const res = await fetchWithTimeout(`${API_BASE_URL}/safety-zones${query}`, {
      headers: { ...authHeader },
    });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data?.items) ? data.items : [];
  } catch {
    return [];
  }
}

export async function createSafetyZoneAPI(payload: SafetyZonePayload): Promise<any | null> {
  try {
    const authHeader = await getAuthHeader();
    if (!authHeader.Authorization) return null;
    const res = await fetchWithTimeout(`${API_BASE_URL}/safety-zones`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...authHeader,
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function verifySafetyZoneAPI(zoneId: string): Promise<any | null> {
  try {
    const authHeader = await getAuthHeader();
    if (!authHeader.Authorization) return null;
    const res = await fetchWithTimeout(`${API_BASE_URL}/safety-zones/${zoneId}/verify`, {
      method: "POST",
      headers: { ...authHeader },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function completeJourneyAPI(id: string): Promise<boolean> {
  try {
    const authHeader = await getAuthHeader();
    const res = await fetchWithTimeout(`${API_BASE_URL}/journeys/${id}/complete`, {
      method: "POST",
      headers: { ...authHeader }
    });
    return res.ok;
  } catch (err) {
    return false;
  }
}

export async function cancelJourneyAPI(id: string): Promise<boolean> {
  try {
    const authHeader = await getAuthHeader();
    const res = await fetchWithTimeout(`${API_BASE_URL}/journeys/${id}/cancel`, {
      method: "POST",
      headers: { ...authHeader }
    });
    return res.ok;
  } catch (err) {
    return false;
  }
}

export async function checkInJourneyAPI(id: string) {
  const completed = await completeJourneyAPI(id);
  if (completed) return true;
  try {
    const authHeader = await getAuthHeader();
    const res = await fetchWithTimeout(`${API_BASE_URL}/journeys/${id}/check-in`, {
      method: "POST",
      headers: { ...authHeader }
    });
    return res.ok;
  } catch (err) {
    return false;
  }
}

export async function fetchIncidentsHistoryAPI(): Promise<IncidentResponse[]> {
  try {
    const authHeader = await getAuthHeader();
    const res = await fetchWithTimeout(`${API_BASE_URL}/incidents`, {
      headers: { ...authHeader }
    });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : (Array.isArray(data?.items) ? data.items : []);
  } catch (err) {
    console.warn("[API] fetchIncidentsHistoryAPI request failed:", err);
    return [];
  }
}

export type LiveSharingMode = "off" | "normal" | "emergency";

export interface LiveLocationRecord {
  user_id: string;
  incident_id?: string | null;
  mode: LiveSharingMode;
  is_sharing: boolean;
  latitude?: number | null;
  longitude?: number | null;
  accuracy_m?: number | null;
  recorded_at?: string | null;
  server_received_at: string;
  updated_at: string;
}

export interface LiveLocationUpsertPayload {
  latitude: number;
  longitude: number;
  accuracy_m?: number | null;
  recorded_at: string;
  mode: "normal" | "emergency";
  incident_id?: string | null;
}

export async function fetchLiveLocationStatusAPI(): Promise<LiveLocationRecord | null> {
  try {
    const authHeader = await getAuthHeader();
    if (!authHeader.Authorization) return null;
    const res = await fetchWithTimeout(`${API_BASE_URL}/locations/live/status`, {
      headers: { ...authHeader },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function setLiveSharingAPI(enabled: boolean): Promise<{ ok: boolean; status: number; data?: LiveLocationRecord }> {
  try {
    const authHeader = await getAuthHeader();
    if (!authHeader.Authorization) return { ok: false, status: 401 };
    const res = await fetchWithTimeout(`${API_BASE_URL}/locations/live/sharing`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...authHeader,
      },
      body: JSON.stringify({ enabled }),
    });
    if (!res.ok) return { ok: false, status: res.status };
    return { ok: true, status: res.status, data: await res.json() };
  } catch {
    return { ok: false, status: 0 };
  }
}

export async function upsertLiveLocationAPI(
  payload: LiveLocationUpsertPayload
): Promise<{ ok: boolean; status: number; data?: LiveLocationRecord }> {
  try {
    const authHeader = await getAuthHeader();
    if (!authHeader.Authorization) return { ok: false, status: 401 };
    const res = await fetchWithTimeout(
      `${API_BASE_URL}/locations/live`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...authHeader,
        },
        body: JSON.stringify(payload),
      },
      5000
    );
    if (!res.ok) return { ok: false, status: res.status };
    return { ok: true, status: res.status, data: await res.json() };
  } catch {
    return { ok: false, status: 0 };
  }
}

export interface DeviceRegisterPayload {
  fcm_token: string;
  platform: "android" | "ios" | "web";
  device_name?: string | null;
}

export interface RegisteredDeviceResponse {
  id: string;
  user_id: string;
  platform: "android" | "ios" | "web";
  device_name?: string | null;
  token_preview: string;
  last_seen_at: string;
  revoked_at?: string | null;
}

export async function registerDeviceAPI(
  payload: DeviceRegisterPayload
): Promise<{ ok: boolean; status: number; data?: RegisteredDeviceResponse }> {
  try {
    const authHeader = await getAuthHeader();
    if (!authHeader.Authorization) return { ok: false, status: 401 };
    const res = await fetchWithTimeout(`${API_BASE_URL}/devices`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...authHeader,
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) return { ok: false, status: res.status };
    return { ok: true, status: res.status, data: await res.json() };
  } catch {
    return { ok: false, status: 0 };
  }
}

export async function revokeDeviceAPI(deviceId: string): Promise<boolean> {
  try {
    const authHeader = await getAuthHeader();
    if (!authHeader.Authorization || !deviceId) return false;
    const res = await fetchWithTimeout(`${API_BASE_URL}/devices/${deviceId}`, {
      method: "DELETE",
      headers: { ...authHeader },
    });
    return res.ok;
  } catch {
    return false;
  }
}
