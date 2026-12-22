import React, { useEffect, useState } from "react";
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Switch,
  SafeAreaView,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Colors, FontFamily, Radii, Spacing, TouchTarget } from "../theme/tokens";
import { APP_RUNTIME_VERSION, APP_VERSION, GUARDIAN_WEB_BASE_URL } from "../config/app-config";
import {
  sosDiagnostics,
  SosDiagnosticsSnapshot,
  maskPhoneNumber,
} from "../services/sos-diagnostics";
import { checkBackendHealthAPI } from "../services/api";
import { resolveAndSyncHandoffMode } from "../services/emergency-contacts";
import {
  openAppInfoSettingsNative,
  openNotificationSettingsNative,
  requestDirectSosPermissions,
} from "../services/direct-sos";

interface DiagnosticsModalProps {
  visible: boolean;
  onClose: () => void;
}

export const DiagnosticsModal: React.FC<DiagnosticsModalProps> = ({ visible, onClose }) => {
  const [snap, setSnap] = useState<SosDiagnosticsSnapshot>(sosDiagnostics.getSnapshot());
  const [checkingHealth, setCheckingHealth] = useState(false);

  useEffect(() => {
    const unsub = sosDiagnostics.subscribe(setSnap);
    return unsub;
  }, []);

  useEffect(() => {
    if (visible) {
      void resolveAndSyncHandoffMode();
    }
  }, [visible]);

  const handleCheckHealth = async () => {
    setCheckingHealth(true);
    try {
      await checkBackendHealthAPI();
    } finally {
      setCheckingHealth(false);
    }
  };

  const handleRequestPermissions = async () => {
    await requestDirectSosPermissions();
    await resolveAndSyncHandoffMode();
  };

  const sms = snap.lastSmsResult;
  const call = snap.lastCallResult;
  const health = snap.lastBackendHealth;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.root}>
        <View style={styles.header}>
          <View style={styles.headerTitleWrap}>
            <Ionicons name="construct-outline" size={20} color={Colors.primary} />
            <Text style={styles.headerTitle}>Diagnostics and dev controls</Text>
          </View>
          <TouchableOpacity
            onPress={onClose}
            style={styles.closeBtn}
            accessibilityRole="button"
            accessibilityLabel="Close diagnostics"
          >
            <Ionicons name="close" size={22} color={Colors.textPrimary} />
          </TouchableOpacity>
        </View>

        <ScrollView contentContainerStyle={styles.scrollContent}>
          {/* Build & Native Status */}
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Native SOS capability</Text>
            <Row label="App version" value={`v${APP_VERSION} (runtime ${APP_RUNTIME_VERSION})`} />
            <Row
              label="DirectSosModule compiled"
              value={snap.nativeModuleAvailable ? "Yes" : "No (JS fallback only)"}
              tone={snap.nativeModuleAvailable ? "ok" : "warn"}
            />
            <Row
              label="SEND_SMS permission"
              value={snap.sendSmsGranted ? "Granted" : "Denied"}
              tone={snap.sendSmsGranted ? "ok" : "warn"}
            />
            <Row
              label="CALL_PHONE permission"
              value={snap.callPhoneGranted ? "Granted" : "Denied"}
              tone={snap.callPhoneGranted ? "ok" : "warn"}
            />
            <Row
              label="Install source"
              value={
                snap.installSource === "play_store"
                  ? "Play Store (com.android.vending)"
                  : `${snap.installSource}${snap.androidApiLevel ? ` (API ${snap.androidApiLevel})` : ""}`
              }
              tone={snap.installSource === "play_store" ? "ok" : undefined}
            />
            <Row
              label="Notifications enabled"
              value={snap.notificationsEnabled ? "Enabled" : "Blocked"}
              tone={snap.notificationsEnabled ? "ok" : "warn"}
            />
            <Row
              label="Default SMS SIM sub ID"
              value={
                snap.defaultSmsSubscriptionId && snap.defaultSmsSubscriptionId > 0
                  ? String(snap.defaultSmsSubscriptionId)
                  : "System default / unavailable"
              }
            />
            <Row
              label="Handoff mode"
              value={`${snap.handoffMode} (${snap.handoffModeSource})`}
            />
            <Row
              label="Verified tracking domain"
              value={GUARDIAN_WEB_BASE_URL || "Unconfigured (maps link only)"}
            />

            <View style={styles.btnRow}>
              <TouchableOpacity
                onPress={handleRequestPermissions}
                style={styles.primaryBtn}
                accessibilityRole="button"
                accessibilityLabel="Request SMS and Phone permissions"
              >
                <Ionicons name="shield-checkmark-outline" size={18} color={Colors.textOnPrimary} />
                <Text style={styles.primaryBtnText}>Request permissions</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => void openAppInfoSettingsNative()}
                style={styles.secondaryBtn}
                accessibilityRole="button"
                accessibilityLabel="Open Android App Info settings"
              >
                <Ionicons name="settings-outline" size={18} color={Colors.textPrimary} />
                <Text style={styles.secondaryBtnText}>App Info</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => void openNotificationSettingsNative()}
                style={styles.secondaryBtn}
                accessibilityRole="button"
                accessibilityLabel="Open Android Notification settings"
              >
                <Ionicons name="notifications-outline" size={18} color={Colors.textPrimary} />
                <Text style={styles.secondaryBtnText}>Notifs</Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Last SMS Result */}
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Last SMS dispatch result</Text>
            {sms ? (
              <>
                <Row label="Time" value={new Date(sms.timestamp).toLocaleString()} />
                <Row label="Path" value={`${sms.mode} / ${sms.proofLevel}`} />
                <Row label="Sent / failed" value={`${sms.sentCount} sent, ${sms.failedCount} failed`} />
                <Row
                  label="Permission denied"
                  value={sms.permissionDenied ? "Yes" : "No"}
                  tone={sms.permissionDenied ? "warn" : "ok"}
                />
                <Row
                  label="SIM subscription"
                  value={`${sms.subscriptionSource || "none"} (${sms.subscriptionId ?? "n/a"})`}
                />
                <Row label="Reason" value={sms.reason} />
                {sms.error ? <Row label="Error" value={sms.error} tone="warn" /> : null}
                {sms.recipients.map((r, i) => (
                  <View key={`${r.recipient}-${i}`} style={styles.recipientBox}>
                    <Text style={styles.recipientTitle}>
                      {maskPhoneNumber(r.recipient)} — {r.status.toUpperCase()} (code {r.resultCode})
                    </Text>
                    <Text style={styles.recipientMeta}>
                      Parts: {r.sentParts ?? 0}/{r.partCount ?? "?"} • Delivery: {r.deliveryStatus || "unknown"}
                      {r.errorMessage ? ` • ${r.errorMessage}` : ""}
                    </Text>
                  </View>
                ))}
              </>
            ) : (
              <Text style={styles.muted}>No SMS dispatch recorded yet.</Text>
            )}
          </View>

          {/* Last Call Result */}
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Last call dispatch result</Text>
            {call ? (
              <>
                <Row label="Time" value={new Date(call.timestamp).toLocaleString()} />
                <Row label="Path" value={call.mode} />
                <Row label="Started" value={call.started ? "Yes" : "No"} tone={call.started ? "ok" : "warn"} />
                <Row
                  label="Permission denied"
                  value={call.permissionDenied ? "Yes" : "No"}
                  tone={call.permissionDenied ? "warn" : "ok"}
                />
                <Row label="Reason" value={call.reason} />
                {call.error ? <Row label="Error" value={call.error} tone="warn" /> : null}
              </>
            ) : (
              <Text style={styles.muted}>No call dispatch recorded yet.</Text>
            )}
          </View>

          {/* Backend Health & Push */}
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Backend and push notifications</Text>
            <Row
              label="FCM token registered"
              value={
                snap.pushStatus.status === "registered"
                  ? `Yes (${snap.pushStatus.deviceId?.slice(0, 8) || "active"})`
                  : `${snap.pushStatus.status}${snap.pushStatus.reason ? ` (${snap.pushStatus.reason})` : ""}`
              }
              tone={snap.pushStatus.status === "registered" ? "ok" : "warn"}
            />
            <Row
              label="Backend push / SMS tier"
              value={
                snap.backendCapabilities.checked
                  ? `push=${snap.backendCapabilities.pushProvider} · sms=${snap.backendCapabilities.smsProvider}${snap.backendCapabilities.smsConfigured ? " (live)" : " (mock/unset)"}`
                  : "Not checked yet"
              }
            />
            {health ? (
              <>
                <Row
                  label="Backend reachable"
                  value={health.reachable ? `Yes (HTTP ${health.status}, ${health.latencyMs}ms)` : `No (${health.error || "offline"})`}
                  tone={health.reachable ? "ok" : "warn"}
                />
                <Row label="Endpoint" value={health.url} />
                <Row label="Checked" value={new Date(health.checkedAt).toLocaleString()} />
              </>
            ) : (
              <Text style={styles.muted}>Tap below to test backend health live.</Text>
            )}

            <TouchableOpacity
              onPress={handleCheckHealth}
              disabled={checkingHealth}
              style={[styles.secondaryBtn, { marginTop: Spacing.md }]}
              accessibilityRole="button"
              accessibilityLabel="Test backend health endpoint"
            >
              <Ionicons name="pulse-outline" size={18} color={Colors.primary} />
              <Text style={styles.secondaryBtnText}>
                {checkingHealth ? "Checking backend..." : "Check backend health"}
              </Text>
            </TouchableOpacity>
          </View>

          {/* Developer Simulators (moved off Home screen) */}
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Developer simulators</Text>
            <View style={styles.switchRow}>
              <View style={{ flex: 1, paddingRight: Spacing.md }}>
                <Text style={styles.switchLabel}>Simulate offline (no internet)</Text>
                <Text style={styles.switchSub}>Queues SOS locally to test outbox drain</Text>
              </View>
              <Switch
                value={snap.simulatedOffline}
                onValueChange={(val) => sosDiagnostics.update({ simulatedOffline: val }, true)}
                trackColor={{ false: Colors.border, true: Colors.warning }}
                thumbColor={Colors.textPrimary}
                accessibilityLabel="Simulate offline network"
              />
            </View>
            <View style={styles.switchRow}>
              <View style={{ flex: 1, paddingRight: Spacing.md }}>
                <Text style={styles.switchLabel}>Simulate GPS unavailable</Text>
                <Text style={styles.switchSub}>Tests SOS behavior without GPS fix</Text>
              </View>
              <Switch
                value={snap.simulatedGpsOff}
                onValueChange={(val) => sosDiagnostics.update({ simulatedGpsOff: val }, true)}
                trackColor={{ false: Colors.border, true: Colors.warning }}
                thumbColor={Colors.textPrimary}
                accessibilityLabel="Simulate GPS unavailable"
              />
            </View>
            <View style={styles.switchRow}>
              <View style={{ flex: 1, paddingRight: Spacing.md }}>
                <Text style={styles.switchLabel}>Show demo hazard pins</Text>
                <Text style={styles.switchSub}>Labeled &ldquo;Demo data&rdquo; on map (Delhi sample points)</Text>
              </View>
              <Switch
                value={snap.showDemoHazards}
                onValueChange={(val) => sosDiagnostics.update({ showDemoHazards: val }, true)}
                trackColor={{ false: Colors.border, true: Colors.primary }}
                thumbColor={Colors.textPrimary}
                accessibilityLabel="Show demo hazard pins"
              />
            </View>
          </View>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
};

const Row: React.FC<{ label: string; value: string; tone?: "ok" | "warn" }> = ({
  label,
  value,
  tone,
}) => (
  <View style={styles.kvRow}>
    <Text style={styles.kvLabel}>{label}</Text>
    <Text
      style={[
        styles.kvValue,
        tone === "ok" && { color: Colors.primary },
        tone === "warn" && { color: Colors.warning },
      ]}
    >
      {value}
    </Text>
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
  headerTitleWrap: { flexDirection: "row", alignItems: "center", gap: Spacing.sm },
  headerTitle: {
    color: Colors.textPrimary,
    fontSize: 16,
    fontWeight: "700",
    fontFamily: FontFamily.heading,
  },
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
  scrollContent: { padding: Spacing.lg, gap: Spacing.lg, paddingBottom: Spacing.xxl },
  card: {
    backgroundColor: Colors.surfaceMuted,
    borderRadius: Radii.card,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: Spacing.lg,
    gap: Spacing.sm,
  },
  sectionTitle: {
    color: Colors.primary,
    fontSize: 14,
    fontWeight: "700",
    marginBottom: Spacing.xs,
    fontFamily: FontFamily.heading,
  },
  kvRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: Spacing.md,
    paddingVertical: Spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: Colors.border,
  },
  kvLabel: { color: Colors.textSecondary, fontSize: 12, flex: 1 },
  kvValue: {
    color: Colors.textPrimary,
    fontSize: 12,
    fontWeight: "600",
    flex: 1.4,
    textAlign: "right",
    fontFamily: FontFamily.mono,
  },
  recipientBox: {
    backgroundColor: Colors.backgroundDeep,
    borderRadius: Radii.control,
    padding: Spacing.sm,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  recipientTitle: { color: Colors.textPrimary, fontSize: 12, fontWeight: "700" },
  recipientMeta: { color: Colors.textSecondary, fontSize: 11, marginTop: 2 },
  muted: { color: Colors.textSecondary, fontSize: 12 },
  btnRow: { flexDirection: "row", gap: Spacing.sm, marginTop: Spacing.sm },
  primaryBtn: {
    flex: 1,
    minHeight: TouchTarget.min,
    borderRadius: Radii.control,
    backgroundColor: Colors.primary,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: Spacing.sm,
    paddingHorizontal: Spacing.md,
  },
  primaryBtnText: { color: Colors.textOnPrimary, fontSize: 13, fontWeight: "700" },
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
  secondaryBtnText: { color: Colors.textPrimary, fontSize: 13, fontWeight: "700" },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: Spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: Colors.border,
  },
  switchLabel: { color: Colors.textPrimary, fontSize: 13, fontWeight: "600" },
  switchSub: { color: Colors.textSecondary, fontSize: 11, marginTop: 2 },
});
