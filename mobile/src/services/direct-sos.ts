import { Linking, NativeModules, PermissionsAndroid, Platform } from "react-native";
import type { SmsRecipientResult } from "./sos-diagnostics";

interface DirectSosNativeInterface {
  hasDirectPermissions(): Promise<{
    sendSms: boolean;
    callPhone: boolean;
    notificationsEnabled?: boolean;
    postNotificationsGranted?: boolean;
    defaultSmsSubscriptionId?: number;
    installerPackage?: string;
    installSource?: string;
    isSideloaded?: boolean;
    androidApiLevel?: number;
  }>;
  getInstallAndPermissionState?(): Promise<{
    sendSms: boolean;
    callPhone: boolean;
    notificationsEnabled?: boolean;
    postNotificationsGranted?: boolean;
    defaultSmsSubscriptionId?: number;
    installerPackage?: string;
    installSource?: string;
    isSideloaded?: boolean;
    androidApiLevel?: number;
  }>;
  openAppInfoSettings?(): Promise<boolean>;
  openNotificationSettings?(): Promise<boolean>;
  sendSilentSms(
    phoneNumbers: string[],
    message: string
  ): Promise<{
    sentCount: number;
    failedCount: number;
    permissionDenied: boolean;
    deliverySupported?: boolean;
    subscriptionId?: number;
    subscriptionSource?: string;
    timedOut?: boolean;
    errorMessage?: string;
    recipients?: SmsRecipientResult[];
  }>;
  placeDirectCall(phoneNumber: string): Promise<{
    started: boolean;
    permissionDenied: boolean;
    subscriptionSource?: string;
    errorMessage?: string;
  }>;
}

const DirectSosNative: DirectSosNativeInterface | undefined =
  Platform.OS === "android"
    ? (NativeModules.DirectSosModule as DirectSosNativeInterface | undefined)
    : undefined;

export interface DirectSosPermissionStatus {
  nativeAvailable: boolean;
  sendSms: boolean;
  callPhone: boolean;
  notificationsEnabled: boolean;
  postNotificationsGranted: boolean;
  defaultSmsSubscriptionId?: number;
  installerPackage: string;
  installSource: "play_store" | "sideload_installer" | "sideload_unknown" | "unknown";
  isSideloaded: boolean;
  androidApiLevel: number;
  error?: string;
}

function normalizeInstallSource(
  rawSource?: string,
  installerPkg?: string
): DirectSosPermissionStatus["installSource"] {
  if (installerPkg === "com.android.vending" || rawSource === "play_store") return "play_store";
  if (rawSource === "sideload_installer") return "sideload_installer";
  if (rawSource === "sideload_unknown") return "sideload_unknown";
  return "unknown";
}

export function isDirectSosNativeAvailable(): boolean {
  return Platform.OS === "android" && Boolean(DirectSosNative);
}

export async function getDirectSosPermissionStatus(): Promise<DirectSosPermissionStatus> {
  const apiLevel = Platform.OS === "android" && typeof Platform.Version === "number" ? Platform.Version : 0;
  if (!DirectSosNative) {
    return {
      nativeAvailable: false,
      sendSms: false,
      callPhone: false,
      notificationsEnabled: true,
      postNotificationsGranted: true,
      installerPackage: "",
      installSource: "unknown",
      isSideloaded: false,
      androidApiLevel: apiLevel,
    };
  }
  try {
    const res = DirectSosNative.getInstallAndPermissionState
      ? await DirectSosNative.getInstallAndPermissionState()
      : await DirectSosNative.hasDirectPermissions();
    const installerPackage = res?.installerPackage || "";
    const installSource = normalizeInstallSource(res?.installSource, installerPackage);
    const isSideloaded =
      typeof res?.isSideloaded === "boolean"
        ? res.isSideloaded
        : installSource !== "play_store" && installSource !== "unknown";

    return {
      nativeAvailable: true,
      sendSms: Boolean(res?.sendSms),
      callPhone: Boolean(res?.callPhone),
      notificationsEnabled: res?.notificationsEnabled ?? true,
      postNotificationsGranted: res?.postNotificationsGranted ?? (res?.notificationsEnabled ?? true),
      defaultSmsSubscriptionId: res?.defaultSmsSubscriptionId,
      installerPackage,
      installSource,
      isSideloaded,
      androidApiLevel: res?.androidApiLevel || apiLevel,
    };
  } catch (err: any) {
    return {
      nativeAvailable: true,
      sendSms: false,
      callPhone: false,
      notificationsEnabled: true,
      postNotificationsGranted: true,
      installerPackage: "",
      installSource: "unknown",
      isSideloaded: false,
      androidApiLevel: apiLevel,
      error: err?.message || "Failed reading native permission status",
    };
  }
}

export async function openAppInfoSettingsNative(): Promise<void> {
  if (Platform.OS === "android" && DirectSosNative?.openAppInfoSettings) {
    try {
      await DirectSosNative.openAppInfoSettings();
      return;
    } catch {
      // Fallback cleanly to Expo/RN Linking settings
    }
  }
  await Linking.openSettings();
}

export async function openNotificationSettingsNative(): Promise<void> {
  if (Platform.OS === "android" && DirectSosNative?.openNotificationSettings) {
    try {
      await DirectSosNative.openNotificationSettings();
      return;
    } catch {
      // Fallback cleanly to App Info settings
    }
  }
  await openAppInfoSettingsNative();
}

export async function requestDirectSosPermissions(): Promise<DirectSosPermissionStatus> {
  if (Platform.OS !== "android") {
    return getDirectSosPermissionStatus();
  }

  try {
    const permissionsToRequest: Array<(typeof PermissionsAndroid.PERMISSIONS)[keyof typeof PermissionsAndroid.PERMISSIONS]> = [
      PermissionsAndroid.PERMISSIONS.SEND_SMS,
      PermissionsAndroid.PERMISSIONS.CALL_PHONE,
    ];
    if (
      typeof Platform.Version === "number" &&
      Platform.Version >= 33 &&
      (PermissionsAndroid.PERMISSIONS as Record<string, any>).POST_NOTIFICATIONS
    ) {
      permissionsToRequest.push((PermissionsAndroid.PERMISSIONS as Record<string, any>).POST_NOTIFICATIONS);
    }

    const granted = await PermissionsAndroid.requestMultiple(permissionsToRequest as any);
    const sendSms =
      granted[PermissionsAndroid.PERMISSIONS.SEND_SMS] === PermissionsAndroid.RESULTS.GRANTED;
    const callPhone =
      granted[PermissionsAndroid.PERMISSIONS.CALL_PHONE] === PermissionsAndroid.RESULTS.GRANTED;

    const refreshed = await getDirectSosPermissionStatus();
    return {
      ...refreshed,
      sendSms: refreshed.nativeAvailable ? refreshed.sendSms || sendSms : sendSms,
      callPhone: refreshed.nativeAvailable ? refreshed.callPhone || callPhone : callPhone,
    };
  } catch (err: any) {
    const current = await getDirectSosPermissionStatus();
    return {
      ...current,
      error: err?.message || "Permission prompt failed",
    };
  }
}

export async function sendSilentSmsNative(
  phoneNumbers: string[],
  message: string
): Promise<{
  sentCount: number;
  failedCount: number;
  permissionDenied: boolean;
  deliverySupported?: boolean;
  subscriptionId?: number;
  subscriptionSource?: string;
  timedOut?: boolean;
  errorMessage?: string;
  recipients?: SmsRecipientResult[];
  unavailable?: boolean;
}> {
  if (!DirectSosNative) {
    return {
      sentCount: 0,
      failedCount: phoneNumbers.length,
      permissionDenied: false,
      unavailable: true,
      errorMessage: "DirectSosModule not compiled into this binary",
    };
  }
  try {
    return await DirectSosNative.sendSilentSms(phoneNumbers, message);
  } catch (err: any) {
    return {
      sentCount: 0,
      failedCount: phoneNumbers.length,
      permissionDenied: false,
      errorMessage: err?.message || "Native sendSilentSms threw an exception",
    };
  }
}

export async function placeDirectCallNative(phoneNumber: string): Promise<{
  started: boolean;
  permissionDenied: boolean;
  subscriptionSource?: string;
  errorMessage?: string;
  unavailable?: boolean;
}> {
  if (!DirectSosNative) {
    return {
      started: false,
      permissionDenied: false,
      unavailable: true,
      errorMessage: "DirectSosModule not compiled into this binary",
    };
  }
  try {
    return await DirectSosNative.placeDirectCall(phoneNumber);
  } catch (err: any) {
    return {
      started: false,
      permissionDenied: false,
      errorMessage: err?.message || "Native placeDirectCall threw an exception",
    };
  }
}
