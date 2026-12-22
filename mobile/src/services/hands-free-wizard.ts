import { requiresRestrictedSettingsSteps } from "./alert-tiers";

export type HandsFreeWizardStep =
  | "module_unavailable"
  | "explain_sideload_restricted"
  | "request_permissions"
  | "notifications_blocked"
  | "partial_ready"
  | "complete";

export interface WizardPermissionInput {
  nativeModuleAvailable: boolean;
  isSideloaded: boolean;
  androidApiLevel: number;
  sendSmsGranted: boolean;
  callPhoneGranted: boolean;
  notificationsEnabled: boolean;
  userConfirmedRestrictedStep: boolean;
  restrictedAutoBlockedDetected?: boolean;
}

/**
 * Pure state machine for the optional Hands-Free (Tier 3) permission wizard.
 * Play Store installs request runtime permissions directly; Android 13+ sideloaded APKs
 * walk users through App Info -> ⋮ -> Allow restricted settings first.
 */
export function computeWizardStep(input: WizardPermissionInput): HandsFreeWizardStep {
  if (!input.nativeModuleAvailable) {
    return "module_unavailable";
  }

  if (input.sendSmsGranted && input.callPhoneGranted && input.notificationsEnabled) {
    return "complete";
  }

  const needsRestricted = requiresRestrictedSettingsSteps(
    input.isSideloaded,
    input.androidApiLevel
  );

  // If restricted settings auto-blocked SMS/Phone/Notification prompt on sideloaded APK, return to guide
  if (
    needsRestricted &&
    (!input.sendSmsGranted || !input.notificationsEnabled) &&
    (input.restrictedAutoBlockedDetected || !input.userConfirmedRestrictedStep)
  ) {
    if (!input.sendSmsGranted) {
      return "explain_sideload_restricted";
    }
  }

  if (!input.sendSmsGranted || !input.callPhoneGranted) {
    if (input.sendSmsGranted && !input.callPhoneGranted && input.notificationsEnabled) {
      return "partial_ready";
    }
    return "request_permissions";
  }

  if (!input.notificationsEnabled) {
    return "notifications_blocked";
  }

  return "complete";
}

/**
 * Detects whether an in-app permission prompt was immediately suppressed by Android's
 * Restricted Settings block on sideloaded APKs (never loops prompts).
 */
export function detectRestrictedSettingsAutoBlock(
  before: Pick<WizardPermissionInput, "isSideloaded" | "androidApiLevel" | "sendSmsGranted">,
  after: Pick<WizardPermissionInput, "sendSmsGranted" | "callPhoneGranted">,
  elapsedMs?: number
): boolean {
  if (!requiresRestrictedSettingsSteps(before.isSideloaded, before.androidApiLevel)) {
    return false;
  }
  if (!before.sendSmsGranted && !after.sendSmsGranted) {
    // Immediate (<450ms) return without granting strongly indicates OS auto-denial / Restricted Settings,
    // or user hasn't yet unlocked Restricted Settings in App Info.
    if (typeof elapsedMs !== "number" || elapsedMs < 450) {
      return true;
    }
  }
  return false;
}
