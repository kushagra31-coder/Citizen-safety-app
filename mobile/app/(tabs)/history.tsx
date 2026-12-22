import React, { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { fetchIncidentsHistoryAPI, IncidentResponse } from "../../src/services/api";
import { Colors, FontFamily, Radii, Spacing } from "../../src/theme/tokens";

export default function HistoryScreen() {
  const [incidents, setIncidents] = useState<IncidentResponse[]>([]);

  useEffect(() => {
    void fetchIncidentsHistoryAPI().then(setIncidents);
  }, []);

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.headerRow}>
        <Ionicons name="time-outline" size={24} color={Colors.primary} />
        <Text style={styles.title}>Incident history</Text>
      </View>
      <Text style={styles.sub}>Past emergency activations and resolution timestamps</Text>

      {incidents.length === 0 ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyText}>No past incidents recorded</Text>
        </View>
      ) : (
        incidents.map((i) => (
          <View key={i.id} style={styles.card}>
            <View style={styles.row}>
              <Text style={styles.triggerText}>
                {(i.trigger || "manual").replace(/_/g, " ")} SOS
              </Text>
              <Text
                style={[
                  styles.statusBadge,
                  i.status === "resolved" ? styles.resolved : styles.active,
                ]}
              >
                {i.status}
              </Text>
            </View>
            <Text style={styles.timeText}>
              Triggered: {new Date(i.started_at || Date.now()).toLocaleString()}
            </Text>
            {i.resolved_at ? (
              <Text style={styles.resolvedTime}>
                Resolved: {new Date(i.resolved_at).toLocaleString()}
              </Text>
            ) : null}
          </View>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { padding: Spacing.lg, paddingTop: 52, gap: Spacing.md },
  headerRow: { flexDirection: "row", alignItems: "center", gap: Spacing.sm },
  title: {
    color: Colors.textPrimary,
    fontSize: 24,
    fontWeight: "800",
    fontFamily: FontFamily.heading,
  },
  sub: { color: Colors.textSecondary, fontSize: 13 },
  emptyBox: {
    backgroundColor: Colors.surfaceMuted,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: Spacing.xl,
    borderRadius: Radii.card,
    alignItems: "center",
  },
  emptyText: { color: Colors.textSecondary, fontSize: 14 },
  card: {
    backgroundColor: Colors.surfaceMuted,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: Spacing.lg,
    borderRadius: Radii.card,
    gap: 4,
  },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  triggerText: {
    color: Colors.textPrimary,
    fontSize: 15,
    fontWeight: "700",
    textTransform: "capitalize",
  },
  statusBadge: {
    fontSize: 11,
    fontWeight: "700",
    paddingVertical: 2,
    paddingHorizontal: Spacing.sm,
    borderRadius: Radii.pill,
    overflow: "hidden",
  },
  resolved: { backgroundColor: Colors.primarySoft, color: Colors.primary },
  active: { backgroundColor: Colors.emergencySoft, color: Colors.emergency },
  timeText: { color: Colors.textSecondary, fontSize: 12 },
  resolvedTime: { color: Colors.textSecondary, fontSize: 12 },
});
