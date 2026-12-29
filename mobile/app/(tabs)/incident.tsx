import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import {
  IncidentResponse,
  fetchIncidentsHistoryDetailedAPI,
} from "../../src/services/api";
import { OutboxItem, offlineOutbox } from "../../src/services/offline-outbox";
import { useAuth } from "../../src/context/AuthContext";
import { AlertStatusTimeline } from "../../src/components/safety/AlertStatusTimeline";
import { Colors, FontFamily, Radii, Spacing, TouchTarget } from "../../src/theme/tokens";

export default function IncidentScreen() {
  const { isDemoSession } = useAuth();
  const [incidents, setIncidents] = useState<IncidentResponse[]>([]);
  const [outbox, setOutbox] = useState<OutboxItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [syncingOutbox, setSyncingOutbox] = useState(false);

  const loadIncidents = async () => {
    setIsLoading(true);
    setFetchError(null);
    try {
      const res = await fetchIncidentsHistoryDetailedAPI();
      if (res.ok) {
        setIncidents(res.data ?? []);
      } else {
        setIncidents([]);
        setFetchError(res.error || "Unable to load incident log.");
      }
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    const unsub = offlineOutbox.subscribe(setOutbox);
    void loadIncidents();
    return unsub;
  }, [isDemoSession]);

  const handleRetryOutbox = async () => {
    setSyncingOutbox(true);
    try {
      await offlineOutbox.sync();
      await loadIncidents();
    } finally {
      setSyncingOutbox(false);
    }
  };

  const latest = incidents.find((i) => i.status !== "resolved") || incidents[0];
  const latestLocal = outbox.find((i) => i.kind !== "resolve_incident");

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Incident log and status</Text>
      <Text style={styles.sub}>
        Real delivery events from device outbox, backend API, push provider, and guardians.
      </Text>

      {/* Pending Offline Outbox Queue */}
      {outbox.length > 0 ? (
        <View style={styles.outboxCard}>
          <View style={styles.outboxHeader}>
            <Ionicons name="cloud-offline-outline" size={20} color={Colors.warning} />
            <Text style={styles.outboxTitle}>
              {outbox.length} queued alert{outbox.length === 1 ? "" : "s"} waiting for upload
            </Text>
          </View>
          {outbox.map((item) => (
            <View key={item.id} style={styles.outboxItem}>
              <Text style={styles.outboxItemTitle}>
                {item.kind === "resolve_incident"
                  ? "MARK SAFE (RESOLVE)"
                  : (item.payload?.trigger || "sos").toUpperCase()}{" "}
                • {item.status} (retries: {item.retry_count})
              </Text>
              <Text style={styles.outboxItemMeta}>
                Queued {new Date(item.queued_at).toLocaleString()}
                {item.next_retry_at
                  ? ` • Next retry ${new Date(item.next_retry_at).toLocaleTimeString()}`
                  : ""}
                {item.last_error ? ` • ${item.last_error}` : ""}
              </Text>
            </View>
          ))}
          <TouchableOpacity
            onPress={() => void handleRetryOutbox()}
            disabled={syncingOutbox || isDemoSession}
            style={styles.retryBtn}
            accessibilityRole="button"
            accessibilityLabel="Retry uploading queued alerts"
          >
            <Ionicons name="refresh-outline" size={18} color={Colors.textOnPrimary} />
            <Text style={styles.retryBtnText}>
              {syncingOutbox ? "Syncing..." : "Retry upload now"}
            </Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {/* Latest Alert Real Pipeline */}
      <View style={styles.sectionBlock}>
        <Text style={styles.sectionHeader}>Latest alert delivery pipeline</Text>
        {latest ? (
          <AlertStatusTimeline
            status={latest.status}
            alertStatus={latest.alert_status}
            queuedAt={latest.started_at}
            serverAcceptedAt={latest.status !== "draft_local" ? latest.started_at : undefined}
            acknowledgedBy={latest.acknowledgements?.[0]?.guardian_name}
            acknowledgedAt={latest.acknowledgements?.[0]?.acknowledged_at}
          />
        ) : latestLocal ? (
          <AlertStatusTimeline
            status="draft_local"
            alertStatus="queued"
            queuedAt={latestLocal.queued_at}
            retryCount={latestLocal.retry_count}
            nextRetryAt={latestLocal.next_retry_at}
            lastError={latestLocal.last_error}
          />
        ) : (
          <View style={styles.emptyCard}>
            <Ionicons name="shield-checkmark-outline" size={28} color={Colors.primary} />
            <Text style={styles.emptyTitle}>No active incidents</Text>
            <Text style={styles.emptyText}>
              Trigger an SOS to see real server, push provider, and guardian acknowledgement timestamps here.
            </Text>
          </View>
        )}
      </View>

      {/* Incident History */}
      <View style={styles.sectionBlock}>
        <View style={styles.historyHeaderRow}>
          <Text style={styles.sectionHeader}>History ({incidents.length})</Text>
          <TouchableOpacity
            onPress={() => void loadIncidents()}
            style={styles.refreshBtn}
            accessibilityRole="button"
            accessibilityLabel="Refresh incident history"
          >
            <Ionicons name="refresh-outline" size={18} color={Colors.primary} />
            <Text style={styles.refreshText}>Refresh</Text>
          </TouchableOpacity>
        </View>

        {isLoading ? (
          <View style={styles.emptyCard}>
            <ActivityIndicator size="small" color={Colors.primary} />
            <Text style={styles.emptyText}>Loading incident log...</Text>
          </View>
        ) : fetchError ? (
          <View style={styles.errorCard}>
            <Ionicons name="alert-circle-outline" size={22} color={Colors.warning} />
            <Text style={styles.errorTitle}>{fetchError}</Text>
            <Text style={styles.emptyText}>
              Verify your account session and check backend health in Diagnostics.
            </Text>
          </View>
        ) : incidents.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyText}>No past emergency incidents recorded.</Text>
          </View>
        ) : (
          incidents.map((inc) => {
            const isResolved = inc.status === "resolved";
            return (
              <View key={inc.id} style={styles.incidentCard}>
                <View style={styles.incidentRow}>
                  <Text style={styles.triggerText}>
                    {(inc.trigger || "manual").replace(/_/g, " ")} SOS
                  </Text>
                  <Text
                    style={[
                      styles.statusBadge,
                      isResolved ? styles.badgeResolved : styles.badgeActive,
                    ]}
                  >
                    {inc.status}
                  </Text>
                </View>
                <Text style={styles.metaText}>
                  Started: {new Date(inc.started_at).toLocaleString()}
                </Text>
                <Text style={styles.metaText}>
                  Provider status: {inc.alert_status || "unknown"}
                </Text>
                {inc.location ? (
                  <Text style={styles.coordsText}>
                    Coordinates: {inc.location.latitude.toFixed(5)}, {inc.location.longitude.toFixed(5)}
                  </Text>
                ) : null}
                {inc.resolved_at ? (
                  <Text style={styles.metaText}>
                    Resolved: {new Date(inc.resolved_at).toLocaleString()}
                  </Text>
                ) : null}
              </View>
            );
          })
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: {
    paddingHorizontal: Spacing.lg,
    paddingTop: 52,
    paddingBottom: Spacing.xxl,
    gap: Spacing.lg,
  },
  title: {
    color: Colors.textPrimary,
    fontSize: 24,
    fontWeight: "800",
    fontFamily: FontFamily.heading,
  },
  sub: { color: Colors.textSecondary, fontSize: 13, lineHeight: 18 },
  outboxCard: {
    backgroundColor: Colors.warningSoft,
    borderWidth: 1,
    borderColor: Colors.warningBorder,
    borderRadius: Radii.card,
    padding: Spacing.lg,
    gap: Spacing.sm,
  },
  outboxHeader: { flexDirection: "row", alignItems: "center", gap: Spacing.sm },
  outboxTitle: { color: Colors.textPrimary, fontSize: 14, fontWeight: "700", flex: 1 },
  outboxItem: {
    backgroundColor: Colors.backgroundDeep,
    borderRadius: Radii.control,
    padding: Spacing.sm,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  outboxItemTitle: { color: Colors.textPrimary, fontSize: 12, fontWeight: "700" },
  outboxItemMeta: { color: Colors.textSecondary, fontSize: 11, marginTop: 2 },
  retryBtn: {
    minHeight: TouchTarget.min,
    borderRadius: Radii.control,
    backgroundColor: Colors.warning,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: Spacing.xs,
  },
  retryBtnText: { color: Colors.background, fontSize: 13, fontWeight: "800" },
  sectionBlock: { gap: Spacing.sm },
  historyHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  sectionHeader: {
    color: Colors.textPrimary,
    fontSize: 16,
    fontWeight: "700",
    fontFamily: FontFamily.heading,
  },
  refreshBtn: {
    minHeight: TouchTarget.min,
    paddingHorizontal: Spacing.md,
    borderRadius: Radii.control,
    backgroundColor: Colors.surfaceMuted,
    borderWidth: 1,
    borderColor: Colors.border,
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.xs,
  },
  refreshText: { color: Colors.primary, fontSize: 13, fontWeight: "700" },
  emptyCard: {
    backgroundColor: Colors.surfaceMuted,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: Radii.card,
    padding: Spacing.xl,
    alignItems: "center",
    gap: Spacing.sm,
  },
  emptyTitle: { color: Colors.textPrimary, fontSize: 15, fontWeight: "700" },
  emptyText: { color: Colors.textSecondary, fontSize: 13, textAlign: "center" },
  errorCard: {
    backgroundColor: Colors.warningSoft,
    borderWidth: 1,
    borderColor: Colors.warningBorder,
    borderRadius: Radii.card,
    padding: Spacing.lg,
    alignItems: "center",
    gap: Spacing.xs,
  },
  errorTitle: { color: Colors.textPrimary, fontSize: 14, fontWeight: "700", textAlign: "center" },
  incidentCard: {
    backgroundColor: Colors.surfaceMuted,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: Radii.card,
    padding: Spacing.md,
    gap: 4,
  },
  incidentRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  triggerText: {
    color: Colors.textPrimary,
    fontSize: 15,
    fontWeight: "700",
    textTransform: "capitalize",
  },
  statusBadge: {
    fontSize: 11,
    fontWeight: "700",
    paddingHorizontal: Spacing.sm,
    paddingVertical: 2,
    borderRadius: Radii.pill,
    overflow: "hidden",
  },
  badgeResolved: { color: Colors.primary, backgroundColor: Colors.primarySoft },
  badgeActive: { color: Colors.emergency, backgroundColor: Colors.emergencySoft },
  metaText: { color: Colors.textSecondary, fontSize: 12 },
  coordsText: { color: Colors.textPrimary, fontSize: 12, fontFamily: FontFamily.mono },
});
