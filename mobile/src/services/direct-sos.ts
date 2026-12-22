import { NativeModules, PermissionsAndroid, Platform } from "react-native";

interface DirectSosNativeInterface {
  hasDirectPermissions(): Promise<{ sendSms: boolean; callPhone: boolean }>;
  sendSilentSms(
    phoneNumbers: string[],
    message: string
  ): Promise<{ sentCount: number; failedCount: number; permissionDenied: boolean }>;
  placeDirectCall(
    phoneNumber: string
  ): Promise<{ started: boolean; permissionDenied: boolean }>;
}

const DirectSosNative: DirectSosNativeInterface | undefined =
  Platform.OS === "android" ? (NativeModules.DirectSosModule as DirectSosNativeInterface | undefined) : undefined;

export interface DirectSosPermissionStatus {
  nativeAvailable: boolean;
  sendSms: boolean;
  callPhone: boolean;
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
    };
  } catch {
    return { nativeAvailable: true, sendSms: false, callPhone: false };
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

    return {
      nativeAvailable: Boolean(DirectSosNative),
      sendSms,
      callPhone,
    };
  } catch {
    return getDirectSosPermissionStatus();
  }
}

export async function sendSilentSmsNative(
  phoneNumbers: string[],
  message: string
): Promise<{ sentCount: number; failedCount: number; permissionDenied: boolean; unavailable?: boolean }> {
  if (!DirectSosNative) {
    return { sentCount: 0, failedCount: phoneNumbers.length, permissionDenied: false, unavailable: true };
  }
  return DirectSosNative.sendSilentSms(phoneNumbers, message);
}

export async function placeDirectCallNative(
  phoneNumber: string
): Promise<{ started: boolean; permissionDenied: boolean; unavailable?: boolean }> {
  if (!DirectSosNative) {
    return { started: false, permissionDenied: false, unavailable: true };
  }
  return DirectSosNative.placeDirectCall(phoneNumber);
}
