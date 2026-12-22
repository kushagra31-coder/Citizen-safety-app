import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Colors, FontFamily, Radii, Spacing } from "../../theme/tokens";

export type TimelineStepState = "done" | "pending" | "failed" | "unknown";

export interface TimelineStep {
  key: string;
  label: string;
  state: TimelineStepState;
  detail: string;
  timestamp?: string;
}

interface AlertStatusTimelineProps {
  status: "draft_local" | "pending_upload" | "active" | "acknowledged" | "resolved" | "expired";
  alertStatus?: "queued" | "provider_accepted" | "provider_failed" | "guardian_acknowledged";
  queuedAt?: string;
  serverAcceptedAt?: string;
  providerState?: "accepted" | "failed" | "queued" | "unknown";
  acknowledgedBy?: string;
  acknowledgedAt?: string;
  retryCount?: number;
  nextRetryAt?: string;
  lastError?: string;
}

export function buildRealIncidentTimeline(input: AlertStatusTimelineProps): TimelineStep[] {
  const isLocalOnly = input.status === "draft_local" || input.status === "pending_upload";
  const serverAccepted = !isLocalOnly;

  const step1: TimelineStep = {
    key: "queued_local",
    label: "Queued on device",
    state: "done",
    detail: isLocalOnly
      ? `Waiting for network${input.retryCount ? ` (attempt ${input.retryCount})` : ""}`
      : "Recorded locally before upload",
    timestamp: input.queuedAt,
  };

  const step2: TimelineStep = {
    key: "server_accepted",
    label: "Received by server",
    state: serverAccepted ? "done" : input.lastError ? "failed" : "pending",
    detail: serverAccepted
      ? "Backend persisted incident"
      : input.nextRetryAt
      ? `Next retry: ${new Date(input.nextRetryAt).toLocaleTimeString()}`
      : input.lastError || "Pending upload",
    timestamp: serverAccepted ? input.serverAcceptedAt : undefined,
  };

  const resolvedProvider: TimelineStepState = !serverAccepted
    ? "pending"
    : input.alertStatus === "guardian_acknowledged" || input.alertStatus === "provider_accepted"
    ? "done"
    : input.alertStatus === "provider_failed"
    ? "failed"
    : input.alertStatus === "queued"
    ? "unknown"
    : "unknown";

  const step3: TimelineStep = {
    key: "push_provider",
    label: "Push provider accepted",
    state: resolvedProvider,
    detail:
      resolvedProvider === "done"
        ? "FCM accepted alert dispatch"
        : resolvedProvider === "failed"
        ? "Provider rejected or unconfigured"
        : !serverAccepted
        ? "Waiting for server receipt"
        : "Provider status unknown (still queued or mock)",
  };

  const ackDone = input.status === "acknowledged" || input.alertStatus === "guardian_acknowledged";
  const step4: TimelineStep = {
    key: "guardian_ack",
    label: "Guardian acknowledged",
    state: ackDone ? "done" : serverAccepted ? "pending" : "unknown",
    detail: ackDone
      ? `${input.acknowledgedBy || "A linked guardian"} confirmed receipt`
      : serverAccepted
      ? "Waiting for human acknowledgement"
      : "Unknown until alert reaches server",
    timestamp: ackDone ? input.acknowledgedAt : undefined,
  };

  return [step1, step2, step3, step4];
}

export const AlertStatusTimeline: React.FC<AlertStatusTimelineProps> = (props) => {
  const steps = buildRealIncidentTimeline(props);

  return (
    <View style={styles.container} accessibilityLabel="Alert delivery timeline">
      {steps.map((step, index) => {
        const iconName: keyof typeof Ionicons.glyphMap =
          step.state === "done"
            ? "checkmark-circle"
            : step.state === "failed"
            ? "alert-circle"
            : step.state === "unknown"
            ? "help-circle-outline"
            : "time-outline";
        const iconColor =
          step.state === "done"
            ? Colors.primary
            : step.state === "failed"
            ? Colors.emergency
            : Colors.warning;

        return (
          <View key={step.key} style={styles.stepRow}>
            <View style={styles.railCol}>
              <Ionicons name={iconName} size={22} color={iconColor} />
              {index < steps.length - 1 ? (
                <View
                  style={[
                    styles.connector,
                    step.state === "done" && styles.connectorDone,
                  ]}
                />
              ) : null}
            </View>
            <View style={styles.stepBody}>
              <View style={styles.stepHeader}>
                <Text style={styles.stepLabel}>{step.label}</Text>
                <Text
                  style={[
                    styles.statePill,
                    step.state === "done" && styles.stateDone,
                    step.state === "failed" && styles.stateFailed,
                    (step.state === "pending" || step.state === "unknown") && styles.statePending,
                  ]}
                >
                  {step.state === "done"
                    ? "Done"
                    : step.state === "failed"
                    ? "Failed"
                    : step.state === "unknown"
                    ? "Unknown"
                    : "Pending"}
                </Text>
              </View>
              <Text style={styles.stepDetail}>
                {step.detail}
                {step.timestamp ? ` • ${new Date(step.timestamp).toLocaleTimeString()}` : ""}
              </Text>
            </View>
          </View>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    width: "100%",
    backgroundColor: Colors.surfaceMuted,
    borderRadius: Radii.card,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: Spacing.lg,
  },
  stepRow: {
    flexDirection: "row",
    alignItems: "stretch",
    gap: Spacing.md,
  },
  railCol: {
    alignItems: "center",
    width: 24,
  },
  connector: {
    width: 2,
    flex: 1,
    minHeight: 16,
    backgroundColor: Colors.border,
    marginVertical: 2,
  },
  connectorDone: {
    backgroundColor: Colors.primary,
  },
  stepBody: {
    flex: 1,
    paddingBottom: Spacing.md,
  },
  stepHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: Spacing.sm,
  },
  stepLabel: {
    color: Colors.textPrimary,
    fontSize: 14,
    fontWeight: "700",
    fontFamily: FontFamily.heading,
    flex: 1,
  },
  statePill: {
    fontSize: 11,
    fontWeight: "700",
    paddingHorizontal: Spacing.sm,
    paddingVertical: 2,
    borderRadius: Radii.pill,
    overflow: "hidden",
  },
  stateDone: {
    color: Colors.primary,
    backgroundColor: Colors.primarySoft,
  },
  stateFailed: {
    color: Colors.emergency,
    backgroundColor: Colors.emergencySoft,
  },
  statePending: {
    color: Colors.warning,
    backgroundColor: Colors.warningSoft,
  },
  stepDetail: {
    color: Colors.textSecondary,
    fontSize: 12,
    marginTop: 2,
    fontFamily: FontFamily.body,
  },
});
