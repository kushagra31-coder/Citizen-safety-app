import { NativeModules, PermissionsAndroid, Platform } from "react-native";
import type { SmsRecipientResult } from "./sos-diagnostics";

interface DirectSosNativeInterface {
  hasDirectPermissions(): Promise<{
    sendSms: boolean;
    callPhone: boolean;
    defaultSmsSubscriptionId?: number;
  }>;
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
  defaultSmsSubscriptionId?: number;
  error?: string;
}

export function isDirectSosNativeAvailable(): boolean {
  return Platform.OS === "android" && Boolean(DirectSosNative);
}

export async function getDirectSosPermissionStatus(): Promise<DirectSosPermissionStatus> {
  if (!DirectSosNative) {
    return { nativeAvailable: false, sendSms: false, callPhone: false };
  }
  try {
    const res = await DirectSosNative.hasDirectPermissions();
    return {
      nativeAvailable: true,
      sendSms: Boolean(res?.sendSms),
      callPhone: Boolean(res?.callPhone),
      defaultSmsSubscriptionId: res?.defaultSmsSubscriptionId,
    };
  } catch (err: any) {
    return {
      nativeAvailable: true,
      sendSms: false,
      callPhone: false,
      error: err?.message || "Failed reading native permission status",
    };
  }
}

export async function requestDirectSosPermissions(): Promise<DirectSosPermissionStatus> {
  if (Platform.OS !== "android") {
    return { nativeAvailable: false, sendSms: false, callPhone: false };
  }

  try {
    const granted = await PermissionsAndroid.requestMultiple([
      PermissionsAndroid.PERMISSIONS.SEND_SMS,
      PermissionsAndroid.PERMISSIONS.CALL_PHONE,
    ]);
    const sendSms =
      granted[PermissionsAndroid.PERMISSIONS.SEND_SMS] === PermissionsAndroid.RESULTS.GRANTED;
    const callPhone =
      granted[PermissionsAndroid.PERMISSIONS.CALL_PHONE] === PermissionsAndroid.RESULTS.GRANTED;

    let defaultSmsSubscriptionId: number | undefined;
    if (DirectSosNative) {
      const check = await DirectSosNative.hasDirectPermissions().catch(() => null);
      defaultSmsSubscriptionId = check?.defaultSmsSubscriptionId;
    }

    return {
      nativeAvailable: Boolean(DirectSosNative),
      sendSms,
      callPhone,
      defaultSmsSubscriptionId,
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
