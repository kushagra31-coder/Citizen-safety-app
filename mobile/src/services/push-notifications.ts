import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { registerDeviceAPI, revokeDeviceAPI } from "./api";
import { sosDiagnostics } from "./sos-diagnostics";

const REGISTERED_DEVICE_ID_KEY = "CITIZEN_SAFETY_REGISTERED_DEVICE_ID_V1";

export type PushRegistrationStatus =
  | { status: "registered"; deviceId: string }
  | { status: "skipped" | "denied" | "unavailable" | "failed"; reason: string };

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

async function ensureAndroidAlertChannel(): Promise<void> {
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync("sos_alerts", {
    name: "Emergency SOS Alerts",
    importance: Notifications.AndroidImportance.MAX,
    vibrationPattern: [0, 350, 200, 350],
    sound: "default",
    enableVibrate: true,
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
  });
}

/**
 * Requests notification permission, fetches the native device push token (FCM on Android),
 * and registers it with POST /api/v1/devices. Fails gracefully on web/simulators/Expo Go.
 */
export async function registerPushDeviceForSession(accessToken?: string | null): Promise<PushRegistrationStatus> {
  const record = (res: PushRegistrationStatus): PushRegistrationStatus => {
    sosDiagnostics.update(
      {
        pushStatus: {
          status: res.status,
          deviceId: res.status === "registered" ? res.deviceId : undefined,
          reason: res.status === "registered" ? undefined : res.reason,
          updatedAt: new Date().toISOString(),
        },
      },
      true
    );
    return res;
  };

  if (!accessToken || accessToken === "mock-demo-access-token") {
    return record({ status: "skipped", reason: "demo_or_signed_out" });
  }
  if (Platform.OS === "web") {
    return record({ status: "skipped", reason: "web_unsupported" });
  }

  try {
    await ensureAndroidAlertChannel();

    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;
    if (existingStatus !== "granted") {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }
    if (finalStatus !== "granted") {
      return record({ status: "denied", reason: "permission_not_granted" });
    }

    const tokenData = await Notifications.getDevicePushTokenAsync();
    const rawToken = typeof tokenData?.data === "string" ? tokenData.data.trim() : "";
    if (!rawToken || rawToken.length < 16) {
      return record({ status: "unavailable", reason: "empty_device_token" });
    }

    const platform = Platform.OS === "ios" ? "ios" : "android";
    const result = await registerDeviceAPI({
      fcm_token: rawToken,
      platform,
      device_name: `${Platform.OS}-device`,
    });
    if (!result.ok || !result.data?.id) {
      return record({ status: "failed", reason: `api_status_${result.status}` });
    }

    await AsyncStorage.setItem(REGISTERED_DEVICE_ID_KEY, result.data.id);
    return record({ status: "registered", deviceId: result.data.id });
  } catch (err: any) {
    console.warn("[Push] Device push registration skipped/unavailable:", err?.message || err);
    return record({ status: "unavailable", reason: err?.message || "native_token_unavailable" });
  }
}

/**
 * Revokes the locally stored registered device token before signing out.
 */
export async function unregisterPushDevice(): Promise<void> {
  try {
    const deviceId = await AsyncStorage.getItem(REGISTERED_DEVICE_ID_KEY);
    if (deviceId) {
      await revokeDeviceAPI(deviceId);
    await AsyncStorage.removeItem(REGISTERED_DEVICE_ID_KEY);
    }
  } catch {
    // Non-blocking cleanup on sign-out
  }
}

export function extractSosIncidentIdFromNotificationData(data: unknown): string | undefined {
  if (!data || typeof data !== "object") return undefined;
  const record = data as Record<string, unknown>;
  if (record.type !== "sos_incident") return undefined;
  return typeof record.incident_id === "string" && record.incident_id.trim()
    ? record.incident_id.trim()
    : undefined;
}

/**
 * Listens for notification taps (including cold-start launches) and invokes
 * the handler when a user opens an incoming Citizen Safety SOS alert.
 */
export function subscribeToSosNotificationResponses(
  onOpenIncident: (incidentId?: string) => void
): () => void {
  if (Platform.OS === "web") {
    return () => {};
  }

  let active = true;
  Notifications.getLastNotificationResponseAsync()
    .then((response) => {
      if (!active || !response) return;
      const data = response.notification.request.content.data;
      if (data && typeof data === "object" && (data as Record<string, unknown>).type === "sos_incident") {
        onOpenIncident(extractSosIncidentIdFromNotificationData(data));
      }
    })
    .catch(() => {});

  const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
    const data = response.notification.request.content.data;
    if (data && typeof data === "object" && (data as Record<string, unknown>).type === "sos_incident") {
      onOpenIncident(extractSosIncidentIdFromNotificationData(data));
    }
  });

  return () => {
    active = false;
    subscription.remove();
  };
}
