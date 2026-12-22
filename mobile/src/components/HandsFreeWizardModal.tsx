import React, { useEffect, useState } from "react";
import {
  Modal,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Colors, FontFamily, Radii, Spacing, TouchTarget } from "../theme/tokens";
import {
  openAppInfoSettingsNative,
  openNotificationSettingsNative,
  requestDirectSosPermissions,
} from "../services/direct-sos";
import { resolveAndSyncHandoffMode } from "../services/emergency-contacts";
import { sosDiagnostics, SosDiagnosticsSnapshot } from "../services/sos-diagnostics";
import {
  computeWizardStep,
  detectRestrictedSettingsAutoBlock,
} from "../services/hands-free-wizard";

interface HandsFreeWizardModalProps {
  visible: boolean;
  onClose: () => void;
  initialTab?: "setup" | "install_safety";
}

export const HandsFreeWizardModal: React.FC<HandsFreeWizardModalProps> = ({
  visible,
  onClose,
  initialTab = "setup",
}) => {
  const [snap, setSnap] = useState<SosDiagnosticsSnapshot>(sosDiagnostics.getSnapshot());
  const [tab, setTab] = useState<"setup" | "install_safety">(initialTab);
  const [userConfirmedRestricted, setUserConfirmedRestricted] = useState(false);
  const [autoBlockedNotice, setAutoBlockedNotice] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);

  useEffect(() => {
    const unsub = sosDiagnostics.subscribe(setSnap);
    return unsub;
  }, []);

  useEffect(() => {
    if (visible) {
      setTab(initialTab);
      setStatusFeedback(null);
      setAutoBlockedNotice(false);
      void resolveAndSyncHandoffMode();
    }
  }, [visible, initialTab]);

  const step = computeWizardStep({
    nativeModuleAvailable: snap.nativeModuleAvailable,
    isSideloaded: snap.isSideloaded,
    androidApiLevel: snap.androidApiLevel,
    sendSmsGranted: snap.sendSmsGranted,
    callPhoneGranted: snap.callPhoneGranted,
    notificationsEnabled: snap.notificationsEnabled,
    userConfirmedRestrictedStep: userConfirmedRestricted,
    restrictedAutoBlockedDetected: autoBlockedNotice,
  });

  const handleCheckAgain = async () => {
    setBusy(true);
    setStatusFeedback(null);
    try {
      setUserConfirmedRestricted(true);
      setAutoBlockedNotice(false);
      await resolveAndSyncHandoffMode();
      const latest = sosDiagnostics.getSnapshot();
      if (latest.sendSmsGranted) {
        setStatusFeedback("SMS permission is already granted and confirmed.");
      } else {
        setStatusFeedback(
          "Checked permissions. Tap Request permissions below to grant SMS & Phone in Android."
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRequestPermissions = async () => {
    setBusy(true);
    setStatusFeedback(null);
    const before = {
      isSideloaded: snap.isSideloaded,
      androidApiLevel: snap.androidApiLevel,
      sendSmsGranted: snap.sendSmsGranted,
    };
    const t0 = Date.now();
    try {
      const after = await requestDirectSosPermissions();
      const elapsed = Date.now() - t0;
      await resolveAndSyncHandoffMode();

      if (
        detectRestrictedSettingsAutoBlock(
          before,
          { sendSmsGranted: after.sendSms, callPhoneGranted: after.callPhone },
          elapsed
        )
      ) {
        setAutoBlockedNotice(true);
        setUserConfirmedRestricted(false);
        setStatusFeedback(
          "Android blocked the permission prompt under Restricted Settings. Follow steps 1–4 first, then tap Check again."
        );
      } else if (after.sendSms && after.callPhone) {
        setStatusFeedback("Hands-free silent SMS and direct call permissions are active.");
      } else if (after.sendSms) {
        setStatusFeedback("Silent SMS granted. Direct call is optional (dialer remains available).");
      } else {
        setStatusFeedback(
          "Permission was not granted yet. SOS still works via Push, Server SMS, and Composer."
        );
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.root}>
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <Ionicons name="shield-checkmark-outline" size={20} color={Colors.primary} />
            <Text style={styles.headerTitle}>Hands-free & install guide</Text>
          </View>
          <TouchableOpacity
            onPress={onClose}
            style={styles.closeBtn}
            accessibilityRole="button"
            accessibilityLabel="Close setup wizard"
          >
            <Ionicons name="close" size={22} color={Colors.textPrimary} />
          </TouchableOpacity>
        </View>

        <View style={styles.tabRow}>
          <TouchableOpacity
            onPress={() => setTab("setup")}
            style={[styles.tabBtn, tab === "setup" && styles.tabBtnActive]}
            accessibilityRole="button"
            accessibilityLabel="Hands-free permissions wizard"
          >
            <Text style={[styles.tabText, tab === "setup" && styles.tabTextActive]}>
              Hands-free setup
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setTab("install_safety")}
            style={[styles.tabBtn, tab === "install_safety" && styles.tabBtnActive]}
            accessibilityRole="button"
            accessibilityLabel="Install and Play Protect guide"
          >
            <Text style={[styles.tabText, tab === "install_safety" && styles.tabTextActive]}>
              Install & safety info
            </Text>
          </TouchableOpacity>
        </View>

        <ScrollView contentContainerStyle={styles.scrollContent}>
          {tab === "setup" ? (
            <>
              <View style={styles.card}>
                <Text style={styles.cardTitle}>Install source & permission check</Text>
                <StatusLine
                  label="Install source"
                  value={
                    snap.installSource === "play_store"
                      ? "Google Play Store (trusted)"
                      : snap.isSideloaded
                      ? `Direct APK / sideload (${snap.installSource})`
                      : "Unknown / non-native"
                  }
                  ok={snap.installSource === "play_store"}
                />
                <StatusLine
                  label="SMS background send"
                  value={snap.sendSmsGranted ? "Granted (Tier 3 active)" : "Off (composer fallback ready)"}
                  ok={snap.sendSmsGranted}
                />
                <StatusLine
                  label="Direct guardian call"
                  value={snap.callPhoneGranted ? "Granted" : "Off (dialer ready)"}
                  ok={snap.callPhoneGranted}
                />
                <StatusLine
                  label="Notifications"
                  value={snap.notificationsEnabled ? "Enabled" : "Blocked in Android settings"}
                  ok={snap.notificationsEnabled}
                />
              </View>

              {statusFeedback ? (
                <View style={styles.infoBanner}>
                  <Ionicons name="information-circle-outline" size={18} color={Colors.primary} />
                  <Text style={styles.bannerText}>{statusFeedback}</Text>
                </View>
              ) : null}

              {step === "explain_sideload_restricted" ? (
                <View style={styles.card}>
                  <Text style={styles.cardTitle}>Why Android blocks SMS on direct APKs</Text>
                  <Text style={styles.bodyText}>
                    Because this app was installed directly (not from the Play Store), Android blocks SMS permission until you allow it once. This is Android protecting you — here is the exact path:
                  </Text>
                  <View style={styles.stepList}>
                    <StepRow num="1" text="Tap Open App Info below to open Citizen Safety in Android Settings." />
                    <StepRow num="2" text="Tap the three-dot menu (⋮) in the top-right corner of App Info." />
                    <StepRow num="3" text='Tap "Allow restricted settings" and confirm with your PIN or fingerprint.' />
                    <StepRow num="4" text="Return here and tap I've done it — check again." />
                  </View>

                  <TouchableOpacity
                    onPress={() => void openAppInfoSettingsNative()}
                    style={styles.primaryBtn}
                    accessibilityRole="button"
                    accessibilityLabel="Open Android App Info settings to allow restricted settings"
                  >
                    <Ionicons name="settings-outline" size={18} color={Colors.textOnPrimary} />
                    <Text style={styles.primaryBtnText}>Open App Info settings</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => void handleCheckAgain()}
                    disabled={busy}
                    style={styles.secondaryBtn}
                    accessibilityRole="button"
                    accessibilityLabel="I have allowed restricted settings, check again"
                  >
                    <Ionicons name="checkmark-circle-outline" size={18} color={Colors.primary} />
                    <Text style={styles.secondaryBtnText}>I&apos;ve done it — check again</Text>
                  </TouchableOpacity>
                </View>
              ) : null}

              {step === "request_permissions" || step === "partial_ready" ? (
                <View style={styles.card}>
                  <Text style={styles.cardTitle}>
                    {step === "partial_ready"
                      ? "Silent SMS is ready (direct call optional)"
                      : "Grant optional hands-free permissions"}
                  </Text>
                  <Text style={styles.bodyText}>
                    {snap.installSource === "play_store"
                      ? "Installed via Google Play — Android does not apply Restricted Settings, so you can grant SMS & Phone directly."
                      : "Now request SMS & Phone permissions inside the app so SOS can send silent texts and place guardian calls without opening Messages or Dialer."}
                  </Text>

                  <TouchableOpacity
                    onPress={() => void handleRequestPermissions()}
                    disabled={busy}
                    style={styles.primaryBtn}
                    accessibilityRole="button"
                    accessibilityLabel="Grant SMS and phone permissions now"
                  >
                    <Ionicons name="flash-outline" size={18} color={Colors.textOnPrimary} />
                    <Text style={styles.primaryBtnText}>
                      {busy ? "Checking..." : "Request SMS & Phone permissions"}
                    </Text>
                  </TouchableOpacity>

                  {snap.isSideloaded ? (
                    <TouchableOpacity
                      onPress={() => {
                        setUserConfirmedRestricted(false);
                        setAutoBlockedNotice(true);
                      }}
                      style={styles.secondaryBtn}
                      accessibilityRole="button"
                      accessibilityLabel="Show Restricted Settings steps again"
                    >
                      <Text style={styles.secondaryBtnText}>Permissions greyed out? Show steps</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              ) : null}

              {!snap.notificationsEnabled ? (
                <View style={styles.card}>
                  <Text style={styles.cardTitle}>Unblock notifications (if greyed out)</Text>
                  <Text style={styles.bodyText}>
                    Android can also block notifications for sideloaded APKs until Restricted Settings are allowed in App Info (⋮ → Allow restricted settings). Without notifications, incoming SOS alerts from guardians will not ring.
                  </Text>
                  <View style={styles.rowBtns}>
                    <TouchableOpacity
                      onPress={() => void openNotificationSettingsNative()}
                      style={styles.secondaryBtnFlex}
                      accessibilityRole="button"
                      accessibilityLabel="Open Android notification settings"
                    >
                      <Text style={styles.secondaryBtnText}>Notification settings</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => void openAppInfoSettingsNative()}
                      style={styles.secondaryBtnFlex}
                      accessibilityRole="button"
                      accessibilityLabel="Open App Info settings"
                    >
                      <Text style={styles.secondaryBtnText}>App Info (⋮)</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : null}

              {step === "complete" ? (
                <View style={styles.card}>
                  <Text style={styles.cardTitle}>Hands-free Tier 3 enabled</Text>
                  <Text style={styles.bodyText}>
                    Silent SMS, direct guardian call, and SOS notifications are all permitted and verified in Diagnostics.
                  </Text>
                  <TouchableOpacity
                    onPress={onClose}
                    style={styles.primaryBtn}
                    accessibilityRole="button"
                    accessibilityLabel="Done"
                  >
                    <Text style={styles.primaryBtnText}>Done</Text>
                  </TouchableOpacity>
                </View>
              ) : null}

              {step === "module_unavailable" ? (
                <View style={styles.card}>
                  <Text style={styles.cardTitle}>Play-safe build (no silent SMS module)</Text>
                  <Text style={styles.bodyText}>
                    This build uses Tier 0 (FCM Push), Tier 1 (Server SMS when configured), and Tier 2 (SMS composer & 112 dialer) without requiring Android SMS permissions.
                  </Text>
                </View>
              ) : null}
            </>
          ) : (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Official install & Play Protect guidance</Text>
              <Text style={styles.bodyText}>
                1. Prefer installing from our official Google Play internal testing link whenever available — Play installs do not trigger sideload warnings or Android Restricted Settings.
              </Text>
              <Text style={styles.bodyText}>
                2. If sideloading our demo APK: Android Play Protect may warn because the app declares SMS permissions for emergency SOS alerts. Only install APKs from our official GitHub Releases page and verify the published SHA-256 checksum.
              </Text>
              <Text style={styles.bodyText}>
                3. Never leave Play Protect turned off. If you temporarily pause Play Protect or approve an unknown app warning to install an official release APK, turn Play Protect back on immediately afterwards.
              </Text>
              <Text style={styles.bodyText}>
                4. You do NOT need SMS or Phone permissions for normal SOS use: cloud push alerts and tap-to-send SMS composer / 112 dialer work cleanly without granting Restricted Settings.
              </Text>
            </View>
          )}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
};

const StatusLine: React.FC<{ label: string; value: string; ok: boolean }> = ({ label, value, ok }) => (
  <View style={styles.statusRow}>
    <Text style={styles.statusLabel}>{label}</Text>
    <Text style={[styles.statusVal, { color: ok ? Colors.primary : Colors.textPrimary }]}>{value}</Text>
  </View>
);

const StepRow: React.FC<{ num: string; text: string }> = ({ num, text }) => (
  <View style={styles.stepRow}>
    <View style={styles.stepNumCircle}>
      <Text style={styles.stepNumText}>{num}</Text>
    </View>
    <Text style={styles.stepText}>{text}</Text>
  </View>
);

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.background },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
    backgroundColor: Colors.surfaceMuted,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  headerLeft: { flexDirection: "row", alignItems: "center", gap: Spacing.sm },
  headerTitle: { color: Colors.textPrimary, fontSize: 16, fontWeight: "700", fontFamily: FontFamily.heading },
  closeBtn: {
    width: TouchTarget.min,
    height: TouchTarget.min,
    borderRadius: Radii.control,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  tabRow: {
    flexDirection: "row",
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.md,
    gap: Spacing.sm,
  },
  tabBtn: {
    flex: 1,
    minHeight: TouchTarget.min,
    borderRadius: Radii.control,
    backgroundColor: Colors.surfaceMuted,
    borderWidth: 1,
    borderColor: Colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
  tabBtnActive: { backgroundColor: Colors.primarySoft, borderColor: Colors.primaryBorder },
  tabText: { color: Colors.textSecondary, fontSize: 13, fontWeight: "700" },
  tabTextActive: { color: Colors.primary },
  scrollContent: { padding: Spacing.lg, gap: Spacing.lg, paddingBottom: Spacing.xxl },
  card: {
    backgroundColor: Colors.surfaceMuted,
    borderRadius: Radii.card,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: Spacing.lg,
    gap: Spacing.sm,
  },
  cardTitle: { color: Colors.textPrimary, fontSize: 15, fontWeight: "700", fontFamily: FontFamily.heading },
  bodyText: { color: Colors.textSecondary, fontSize: 13, lineHeight: 19 },
  statusRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: Spacing.md,
    paddingVertical: Spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: Colors.border,
  },
  statusLabel: { color: Colors.textSecondary, fontSize: 12 },
  statusVal: { fontSize: 12, fontWeight: "700", flex: 1, textAlign: "right" },
  infoBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.sm,
    backgroundColor: Colors.primarySoft,
    borderWidth: 1,
    borderColor: Colors.primaryBorder,
    borderRadius: Radii.card,
    padding: Spacing.md,
  },
  bannerText: { color: Colors.textPrimary, fontSize: 12, flex: 1, lineHeight: 17 },
  stepList: { gap: Spacing.sm, marginVertical: Spacing.xs },
  stepRow: { flexDirection: "row", alignItems: "flex-start", gap: Spacing.sm },
  stepNumCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: Colors.primarySoft,
    borderWidth: 1,
    borderColor: Colors.primaryBorder,
    alignItems: "center",
    justifyContent: "center",
  },
  stepNumText: { color: Colors.primary, fontSize: 12, fontWeight: "800" },
  stepText: { color: Colors.textPrimary, fontSize: 13, lineHeight: 18, flex: 1 },
  primaryBtn: {
    minHeight: TouchTarget.min,
    borderRadius: Radii.control,
    backgroundColor: Colors.primary,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: Spacing.sm,
    paddingHorizontal: Spacing.md,
    marginTop: Spacing.xs,
  },
  primaryBtnText: { color: Colors.textOnPrimary, fontSize: 13, fontWeight: "800" },
  secondaryBtn: {
    minHeight: TouchTarget.min,
    borderRadius: Radii.control,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: Spacing.sm,
    paddingHorizontal: Spacing.md,
  },
  secondaryBtnFlex: {
    flex: 1,
    minHeight: TouchTarget.min,
    borderRadius: Radii.control,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: Spacing.md,
  },
  secondaryBtnText: { color: Colors.textPrimary, fontSize: 13, fontWeight: "700" },
  rowBtns: { flexDirection: "row", gap: Spacing.sm },
});
