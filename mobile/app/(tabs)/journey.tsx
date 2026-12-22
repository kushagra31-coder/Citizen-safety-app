import React, { useState, useEffect, useMemo } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Alert,
  ActivityIndicator
} from "react-native";
import { useRouter } from "expo-router";
import * as Location from "expo-location";
import {
  createJourneyAPI,
  fetchGuardiansAPI,
  fetchJourneysAPI,
  checkInJourneyAPI,
  cancelJourneyAPI,
} from "../../src/services/api";
import { SafetyMap } from "../../src/components/SafetyMap";
import { ReportHazardModal } from "../../src/components/ReportHazardModal";
import {
  safetyRadarService,
  SafeRouteOption,
  SafetyHazardReport,
} from "../../src/services/safety-radar";
import {
  emergencyContactsService,
  EmergencyContact,
  sendSMSToPhones,
  sendWhatsAppToPhone,
} from "../../src/services/emergency-contacts";
import { locationTrailService, TrailPoint } from "../../src/services/location-trail";
import { generateSecureUUID } from "../../src/utils/uuid";
import { validateSafeText } from "../../src/utils/validation";

interface SelectableGuardian {
  key: string;
  guardianId?: string;
  name: string;
  phone: string;
  isLinkedAccount: boolean;
}

export default function JourneyScreen() {
  const router = useRouter();
  const [destination, setDestination] = useState("");
  const [etaMinutes, setEtaMinutes] = useState("25");
  const [selectedGuardianKey, setSelectedGuardianKey] = useState<string>("");
  const [contacts, setContacts] = useState<EmergencyContact[]>([]);
  const [linkedGuardians, setLinkedGuardians] = useState<any[]>([]);
  const [safetyZones, setSafetyZones] = useState<SafetyHazardReport[]>([]);
  const [locationTrail, setLocationTrail] = useState<TrailPoint[]>([]);
  const [journeys, setJourneys] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRouting, setIsRouting] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [location, setLocation] = useState<{ latitude: number; longitude: number } | null>(null);
  const [destCoord, setDestCoord] = useState<{ latitude: number; longitude: number; label: string } | null>(null);
  const [roadRoute, setRoadRoute] = useState<{
    distanceKm: number;
    durationMinutes: number;
    points: Array<{ latitude: number; longitude: number }>;
  } | null>(null);
  const [routeType, setRouteType] = useState<"SAFEST" | "FASTEST">("SAFEST");
  const [showHazardModal, setShowHazardModal] = useState(false);
  const [mapInteracting, setMapInteracting] = useState(false);

  const loadJourneysAndGuardians = async () => {
    setIsLoading(true);
    setFetchError(null);
    try {
      const [list, linked] = await Promise.all([
        fetchJourneysAPI(),
        fetchGuardiansAPI(),
      ]);
      setJourneys(Array.isArray(list) ? list : []);
      setLinkedGuardians(Array.isArray(linked) ? linked : []);
    } catch (e: any) {
      setFetchError(e?.message || "Could not connect to backend");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadJourneysAndGuardians();
    const unsubContacts = emergencyContactsService.subscribe(setContacts);
    const unsubTrail = locationTrailService.subscribe(setLocationTrail);

    let sub: Location.LocationSubscription | null = null;
    let isMounted = true;

    const initGpsAndZones = async () => {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status === "granted" && isMounted) {
          const initial = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
          if (initial?.coords && isMounted) {
            setLocation(initial.coords);
            const zones = await safetyRadarService.syncCommunityHazardsFromBackend(
              initial.coords.latitude,
              initial.coords.longitude
            );
            if (isMounted) setSafetyZones(zones);
          }
          sub = await Location.watchPositionAsync(
            { accuracy: Location.Accuracy.Balanced, distanceInterval: 15, timeInterval: 8000 },
            (pos) => {
              if (isMounted && pos?.coords) setLocation(pos.coords);
            }
          );
          return;
        }
      } catch {
        // Offline/GPS denied fallback below
      }
      const fallbackZones = await safetyRadarService.syncCommunityHazardsFromBackend();
      if (isMounted) setSafetyZones(fallbackZones);
    };

    void initGpsAndZones();
    return () => {
      isMounted = false;
      unsubContacts();
      unsubTrail();
      if (sub) sub.remove();
    };
  }, []);

  const selectableGuardians: SelectableGuardian[] = useMemo(() => {
    const items: SelectableGuardian[] = [];
    for (const g of linkedGuardians) {
      if (g.status && g.status !== "accepted") continue;
      items.push({
        key: `linked:${g.guardian_id || g.id}`,
        guardianId: String(g.guardian_id || g.id),
        name: g.display_name || "Linked App Guardian",
        phone: g.phone_number || "",
        isLinkedAccount: true,
      });
    }
    for (const c of contacts) {
      if (c.isSelf) continue;
      items.push({
        key: `contact:${c.id}`,
        name: c.name,
        phone: c.phone,
        isLinkedAccount: false,
      });
    }
    return items;
  }, [linkedGuardians, contacts]);

  useEffect(() => {
    if (selectableGuardians.length > 0 && !selectableGuardians.some((g) => g.key === selectedGuardianKey)) {
      setSelectedGuardianKey(selectableGuardians[0].key);
    }
  }, [selectableGuardians, selectedGuardianKey]);

  const activeOriginLat = location?.latitude ?? 28.6139;
  const activeOriginLon = location?.longitude ?? 77.2090;

  const routeOptions: SafeRouteOption[] = useMemo(
    () =>
      safetyRadarService.getSafeRouteOptions(
        activeOriginLat,
        activeOriginLon,
        destCoord?.label || destination.trim() || "Selected Destination",
        {
          destLat: destCoord?.latitude,
          destLon: destCoord?.longitude,
          hazards: safetyZones,
          roadPoints: roadRoute?.points,
          roadDistanceKm: roadRoute?.distanceKm,
          roadDurationMinutes: roadRoute?.durationMinutes,
        }
      ),
    [activeOriginLat, activeOriginLon, destCoord, destination, safetyZones, roadRoute]
  );

  const activeRoute = routeOptions.find((r) => r.type === routeType) || routeOptions[0];
  const safeOption = routeOptions.find((r) => r.type === "SAFEST") || routeOptions[0];
  const fastOption = routeOptions.find((r) => r.type === "FASTEST") || routeOptions[1];

  const handleFindRoute = async () => {
    const check = validateSafeText(destination, "Destination", { minLen: 2, maxLen: 160 });
    if (!check.valid) {
      Alert.alert("Invalid Destination", check.error || "Enter a real destination name.");
      return;
    }
    setIsRouting(true);
    try {
      const geo = await safetyRadarService.geocodeDestination(check.normalized, activeOriginLat, activeOriginLon);
      const targetLat = geo?.latitude ?? activeOriginLat + 0.014;
      const targetLon = geo?.longitude ?? activeOriginLon + 0.011;
      const resolvedLabel = geo?.displayName || check.normalized;

      setDestCoord({ latitude: targetLat, longitude: targetLon, label: resolvedLabel });
      const [road, zones] = await Promise.all([
        safetyRadarService.fetchRoadRoute(activeOriginLat, activeOriginLon, targetLat, targetLon),
        safetyRadarService.syncCommunityHazardsFromBackend(targetLat, targetLon),
      ]);
      setRoadRoute(road);
      setSafetyZones(zones);
      setEtaMinutes(String(Math.max(5, road.durationMinutes)));
    } finally {
      setIsRouting(false);
    }
  };

  const handleStartJourney = async () => {
    const destCheck = validateSafeText(destination, "Destination", { minLen: 2, maxLen: 160 });
    if (!destCheck.valid) {
      Alert.alert("Destination Required", destCheck.error || "Enter where you are travelling to.");
      return;
    }
    const parsedEta = Math.min(1440, Math.max(2, parseInt(etaMinutes, 10) || 25));
    const chosenGuardian = selectableGuardians.find((g) => g.key === selectedGuardianKey);
    const acceptedGuardianIds = linkedGuardians
      .filter((g) => !g.status || g.status === "accepted")
      .map((g) => String(g.guardian_id || g.id));

    const res = await createJourneyAPI(destCheck.normalized, parsedEta, {
      destination_lat: destCoord?.latitude,
      destination_lon: destCoord?.longitude,
      guardian_ids: acceptedGuardianIds.length > 0 ? acceptedGuardianIds : undefined,
      client_event_id: generateSecureUUID(),
    });

    const locLink = location
      ? `https://maps.google.com/?q=${location.latitude},${location.longitude}`
      : "GPS acquiring";
    const shareMsg =
      `🛡️ Citizen Safety Journey Started!\n` +
      `Destination: ${destCheck.normalized}\n` +
      `ETA: ${parsedEta} mins (${routeType === "SAFEST" ? "Safest Route" : "Fastest Cut"} • Score ${activeRoute.safetyScore}/10)\n` +
      `📍 Current GPS: ${locLink}`;

    if (res) {
      const pushCount = Number(res.notified_guardian_devices || 0);
      Alert.alert(
        "Safe Journey Active",
        pushCount > 0
          ? `Sent push alerts to ${pushCount} guardian device(s). Also send SMS/WhatsApp update?`
          : `Journey saved for ${destCheck.normalized} (ETA ${parsedEta}m). Notify ${chosenGuardian?.name || "your guardian"} now?`,
        [
          { text: "Done", style: "cancel" },
          ...(chosenGuardian?.phone && chosenGuardian.phone.replace(/\D/g, "").length >= 10
            ? [
                { text: "💬 WhatsApp", onPress: () => void sendWhatsAppToPhone(chosenGuardian.phone, shareMsg) },
                { text: "✉️ SMS", onPress: () => void sendSMSToPhones([chosenGuardian.phone], shareMsg) },
              ]
            : [{ text: "✉️ SMS Contacts", onPress: () => void sendSMSToPhones(contacts.filter((c) => !c.isSelf).map((c) => c.phone), shareMsg) }]),
        ]
      );
      void loadJourneysAndGuardians();
    } else {
      Alert.alert("Backend Unavailable", "Could not save journey to server. Sharing via SMS/WhatsApp instead?", [
        { text: "Cancel", style: "cancel" },
        { text: "✉️ Send SMS", onPress: () => void sendSMSToPhones(contacts.filter((c) => !c.isSelf).map((c) => c.phone), shareMsg) },
      ]);
    }
  };

  const handleCheckIn = async (id: string) => {
    const ok = await checkInJourneyAPI(id);
    Alert.alert(ok ? "Safe Check-in" : "Check-in Failed", ok ? "Checked in safely! Linked guardians notified." : "Could not reach backend.");
    void loadJourneysAndGuardians();
  };

  const handleCancelJourney = async (id: string) => {
    Alert.alert(
      "Cancel Safe Journey",
      "Are you sure you want to cancel this active journey?",
      [
        { text: "Keep Active", style: "cancel" },
        {
          text: "Yes, Cancel",
          style: "destructive",
          onPress: async () => {
            await cancelJourneyAPI(id);
            Alert.alert("Journey Cancelled", "Safe Journey has been cancelled.");
            void loadJourneysAndGuardians();
          },
        },
      ]
    );
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      scrollEnabled={!mapInteracting}
    >
      <Text style={styles.stepBadge}>LIVE POSTGIS SAFETY ROUTING & GUARDIAN SYNC</Text>

      <Text style={styles.title}>Safe Route & Commute 🚗</Text>
      <Text style={styles.sub}>
        Live map routing scored against nearby PostGIS safety havens and hazards.
      </Text>

      {/* Interactive Safe Route Map Card */}
      <View style={styles.mapCard}>
        <View style={styles.mapHeaderRow}>
          <Text style={styles.mapSectionTitle}>🗺️ Safe Route Navigation</Text>
          <View style={routeType === "SAFEST" ? styles.safeRouteBadge : styles.fastRouteBadge}>
            <Text style={routeType === "SAFEST" ? styles.safeBadgeText : styles.fastBadgeText}>
              Score: {activeRoute.safetyScore.toFixed(1)}/10 ({activeRoute.safetyScore >= 7 ? "Safe" : "Caution"})
            </Text>
          </View>
        </View>

        <SafetyMap
          latitude={location?.latitude}
          longitude={location?.longitude}
          locationTrail={locationTrail}
          routeCoordinates={activeRoute.waypoints}
          routeColor={routeType === "SAFEST" ? "#10b981" : "#f59e0b"}
          destination={destCoord}
          safetyZones={safetyZones}
          height={260}
          onOpenMapManager={() => router.push("/offline-maps" as any)}
          onInteractionChange={setMapInteracting}
        />

        <View style={styles.mapActionRow}>
          <TouchableOpacity onPress={() => setShowHazardModal(true)} style={styles.pinZoneBtn}>
            <Text style={styles.pinZoneBtnText}>📍 Pin Hazard / Safe Haven ({safetyZones.length})</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={async () => {
              const synced = await safetyRadarService.syncCommunityHazardsFromBackend(location?.latitude, location?.longitude);
              setSafetyZones(synced);
            }}
            style={styles.syncZoneBtn}
          >
            <Text style={styles.syncZoneBtnText}>🔄 Sync Zones</Text>
          </TouchableOpacity>
        </View>

        {/* Route Selector Tabs (Safest vs Fastest) */}
        <View style={styles.routeToggleRow}>
          <TouchableOpacity
            onPress={() => setRouteType("SAFEST")}
            style={[styles.routeTab, routeType === "SAFEST" && styles.routeTabSafeActive]}
          >
            <Text style={styles.routeTabIcon}>🛡️</Text>
            <View style={{ flex: 1 }}>
              <Text style={[styles.routeTabText, routeType === "SAFEST" && styles.routeTabTextActive]}>
                Safest Route
              </Text>
              <Text style={styles.routeTabSub}>
                {safeOption.distanceKm} km • {safeOption.durationMinutes}m • {safeOption.safetyScore}/10
              </Text>
            </View>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => setRouteType("FASTEST")}
            style={[styles.routeTab, routeType === "FASTEST" && styles.routeTabFastActive]}
          >
            <Text style={styles.routeTabIcon}>⚡</Text>
            <View style={{ flex: 1 }}>
              <Text style={[styles.routeTabText, routeType === "FASTEST" && styles.routeTabTextActive]}>
                Fastest Route
              </Text>
              <Text style={styles.routeTabSub}>
                {fastOption.distanceKm} km • {fastOption.durationMinutes}m • {fastOption.safetyScore}/10
              </Text>
            </View>
          </TouchableOpacity>
        </View>

        {/* Route Insights Checklist */}
        <View style={styles.insightsBox}>
          <Text style={styles.insightsTitle}>Live Route Safety Audit ({safetyZones.length} DB zones checked):</Text>
          {activeRoute.highlights.map((h, i) => (
            <Text key={i} style={styles.insightItem}>
              • {h}
            </Text>
          ))}
        </View>
      </View>

      {/* Setup Form Card */}
      <View style={styles.card}>
        <Text style={styles.sectionHeader}>📍 Start Safe Journey Flow</Text>

        <Text style={styles.label}>Destination</Text>
        <View style={styles.destInputRow}>
          <TextInput
            value={destination}
            onChangeText={setDestination}
            style={[styles.input, { flex: 1, marginBottom: 0 }]}
            placeholder="Search real place (e.g. Railway Station, Sector 18)"
            placeholderTextColor="#64748b"
          />
          <TouchableOpacity onPress={handleFindRoute} disabled={isRouting} style={styles.findRouteBtn}>
            <Text style={styles.findRouteBtnText}>{isRouting ? "..." : "Route 🗺️"}</Text>
          </TouchableOpacity>
        </View>

        {destCoord && (
          <Text style={styles.resolvedDestHint}>
            📌 Route locked to: {destCoord.label} ({destCoord.latitude.toFixed(4)}, {destCoord.longitude.toFixed(4)})
          </Text>
        )}

        <Text style={[styles.label, { marginTop: 14 }]}>Estimated Travel Time (Minutes)</Text>
        <TextInput
          value={etaMinutes}
          onChangeText={setEtaMinutes}
          keyboardType="numeric"
          style={styles.input}
          placeholder="25"
          placeholderTextColor="#64748b"
        />

        <Text style={styles.label}>Notify Trusted Guardian / Relation</Text>
        {selectableGuardians.length === 0 ? (
          <TouchableOpacity onPress={() => router.push("/guardians" as any)} style={styles.emptyGuardianLink}>
            <Text style={styles.emptyGuardianLinkText}>
              ⚠️ No guardian relations linked yet. Tap here to add a guardian before travelling →
            </Text>
          </TouchableOpacity>
        ) : (
          <View style={styles.guardianList}>
            {selectableGuardians.map((g) => {
              const isSelected = selectedGuardianKey === g.key;
              return (
                <TouchableOpacity
                  key={g.key}
                  onPress={() => setSelectedGuardianKey(g.key)}
                  activeOpacity={0.7}
                  style={[styles.guardianPill, isSelected ? styles.guardianPillSelected : styles.guardianPillUnselected]}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.guardianPillText, isSelected ? styles.textSelected : styles.textUnselected]}>
                      {g.name} {g.isLinkedAccount ? "🟢 (App Push)" : "📱 (SMS/WA)"}
                    </Text>
                    {g.phone ? <Text style={styles.guardianSubPhone}>{g.phone}</Text> : null}
                  </View>
                  <Text style={isSelected ? styles.selectedDot : styles.unselectedDot}>
                    {isSelected ? "🔘 Selected" : "⚪ Select"}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        )}

        <TouchableOpacity onPress={handleStartJourney} activeOpacity={0.7} style={styles.startBtn}>
          <Text style={styles.startBtnText}>Start Safe Journey & Notify Guardians 🚀</Text>
        </TouchableOpacity>
      </View>

      {/* Active Journeys Section */}
      <Text style={styles.activeSectionTitle}>Active Commute Safeguards ({journeys.length})</Text>
      {isLoading ? (
        <View style={styles.emptyCard}>
          <ActivityIndicator size="small" color="#ec4899" />
          <Text style={[styles.emptyText, { marginTop: 8 }]}>Loading active travel safeguards...</Text>
        </View>
      ) : fetchError ? (
        <View style={styles.emptyCard}>
          <Text style={[styles.emptyText, { color: "#f87171", fontWeight: "700" }]}>
            ⚠️ Backend Unreachable ({fetchError})
          </Text>
          <TouchableOpacity onPress={loadJourneysAndGuardians} activeOpacity={0.7} style={styles.retryBtn}>
            <Text style={styles.retryBtnText}>🔄 Retry Connection</Text>
          </TouchableOpacity>
        </View>
      ) : journeys.length === 0 ? (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyText}>
            No active journey yet. Search a destination above and start a journey to notify guardians.
          </Text>
          <TouchableOpacity onPress={loadJourneysAndGuardians} activeOpacity={0.7} style={[styles.retryBtn, { marginTop: 12 }]}>
            <Text style={styles.retryBtnText}>🔄 Refresh</Text>
          </TouchableOpacity>
        </View>
      ) : (
        journeys.map((j) => (
          <View key={j.id} style={styles.journeyCard}>
            <View style={styles.journeyRow}>
              <Text style={styles.destText}>{j.destination_label}</Text>
              <Text style={styles.statusBadge}>{j.status?.toUpperCase() || "IN_PROGRESS"}</Text>
            </View>
            <Text style={styles.etaText}>
              ETA: {new Date(j.eta_at || Date.now() + 25 * 60000).toLocaleTimeString()}
            </Text>
            {(j.status === "active" || j.status === "in_progress") && (
              <View style={{ flexDirection: "row", gap: 10, marginTop: 10 }}>
                <TouchableOpacity onPress={() => handleCheckIn(j.id)} activeOpacity={0.7} style={[styles.checkInBtn, { flex: 1, marginTop: 0 }]}>
                  <Text style={styles.checkInText}>Check-in Safely ✓</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => handleCancelJourney(j.id)} activeOpacity={0.7} style={[styles.cancelJourneyBtn, { flex: 1 }]}>
                  <Text style={styles.cancelJourneyText}>Cancel ✕</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        ))
      )}

      <ReportHazardModal
        visible={showHazardModal}
        onClose={() => setShowHazardModal(false)}
        latitude={activeOriginLat}
        longitude={activeOriginLon}
        onHazardReported={(hazard) => setSafetyZones((prev) => [hazard, ...prev])}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#080d1a" },
  content: { paddingHorizontal: 16, paddingTop: 54, paddingBottom: 40 },
  stepBadge: { color: "#ec4899", fontSize: 11, fontWeight: "900", letterSpacing: 0.5, marginBottom: 4 },
  title: { color: "#FFFFFF", fontSize: 26, fontWeight: "900", marginBottom: 4 },
  sub: { color: "#94a3b8", fontSize: 13, marginBottom: 16 },
  mapCard: {
    backgroundColor: "#0d1527",
    borderWidth: 1.5,
    borderColor: "#1e3a8a",
    padding: 16,
    borderRadius: 20,
    marginBottom: 20,
  },
  mapHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  mapSectionTitle: { color: "#38bdf8", fontSize: 15, fontWeight: "800" },
  safeRouteBadge: { backgroundColor: "#064e3b", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10, borderWidth: 1, borderColor: "#10b981" },
  fastRouteBadge: { backgroundColor: "#78350f", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10, borderWidth: 1, borderColor: "#f59e0b" },
  safeBadgeText: { color: "#34d399", fontSize: 11, fontWeight: "800" },
  fastBadgeText: { color: "#fbbf24", fontSize: 11, fontWeight: "800" },
  mapActionRow: { flexDirection: "row", gap: 8, marginTop: 10 },
  pinZoneBtn: { flex: 1, backgroundColor: "#1e293b", paddingVertical: 9, paddingHorizontal: 10, borderRadius: 10, alignItems: "center", borderWidth: 1, borderColor: "#334155" },
  pinZoneBtnText: { color: "#f8fafc", fontSize: 11, fontWeight: "800" },
  syncZoneBtn: { backgroundColor: "#0f172a", paddingVertical: 9, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor: "#1e3a8a" },
  syncZoneBtnText: { color: "#38bdf8", fontSize: 11, fontWeight: "800" },
  routeToggleRow: { flexDirection: "row", gap: 10, marginTop: 12, marginBottom: 12 },
  routeTab: { flex: 1, flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "#090e1d", borderWidth: 1, borderColor: "#1e293b", padding: 10, borderRadius: 14 },
  routeTabSafeActive: { borderColor: "#10b981", backgroundColor: "rgba(16, 185, 129, 0.12)" },
  routeTabFastActive: { borderColor: "#f59e0b", backgroundColor: "rgba(245, 158, 11, 0.12)" },
  routeTabIcon: { fontSize: 20 },
  routeTabText: { color: "#94a3b8", fontSize: 13, fontWeight: "800" },
  routeTabTextActive: { color: "#FFFFFF" },
  routeTabSub: { color: "#64748b", fontSize: 10, marginTop: 2 },
  insightsBox: { backgroundColor: "#090e1d", padding: 12, borderRadius: 12, borderWidth: 1, borderColor: "#1e293b" },
  insightsTitle: { color: "#38bdf8", fontSize: 11, fontWeight: "800", marginBottom: 6 },
  insightItem: { color: "#94a3b8", fontSize: 11, lineHeight: 16, marginBottom: 2 },
  card: { backgroundColor: "#0d1527", borderWidth: 1, borderColor: "#1e293b", padding: 18, borderRadius: 20, marginBottom: 24 },
  sectionHeader: { color: "#38bdf8", fontSize: 16, fontWeight: "800", marginBottom: 16 },
  label: { color: "#94a3b8", fontSize: 13, marginBottom: 6, fontWeight: "700" },
  destInputRow: { flexDirection: "row", gap: 8, alignItems: "center" },
  findRouteBtn: { backgroundColor: "#0284c7", paddingHorizontal: 14, paddingVertical: 14, borderRadius: 14 },
  findRouteBtnText: { color: "#ffffff", fontSize: 13, fontWeight: "900" },
  resolvedDestHint: { color: "#34d399", fontSize: 11, fontWeight: "700", marginTop: 6 },
  input: { backgroundColor: "#090e1d", color: "#FFFFFF", borderWidth: 1, borderColor: "#1e293b", padding: 14, borderRadius: 14, marginBottom: 16, fontSize: 14 },
  emptyGuardianLink: { backgroundColor: "#451a03", borderWidth: 1, borderColor: "#d97706", padding: 12, borderRadius: 12, marginBottom: 16 },
  emptyGuardianLinkText: { color: "#fde68a", fontSize: 12, fontWeight: "700" },
  guardianList: { gap: 10, marginBottom: 20 },
  guardianPill: { paddingVertical: 12, paddingHorizontal: 14, borderRadius: 14, borderWidth: 1, flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  guardianPillSelected: { backgroundColor: "#9d174d", borderColor: "#ec4899" },
  guardianPillUnselected: { backgroundColor: "#090e1d", borderColor: "#1e293b" },
  guardianPillText: { fontSize: 13, fontWeight: "700" },
  guardianSubPhone: { color: "#cbd5e1", fontSize: 11, marginTop: 2 },
  textSelected: { color: "#FFFFFF" },
  textUnselected: { color: "#94a3b8" },
  selectedDot: { color: "#fbcfe8", fontSize: 12, fontWeight: "700" },
  unselectedDot: { color: "#64748b", fontSize: 12, fontWeight: "600" },
  startBtn: { backgroundColor: "#be185d", padding: 16, borderRadius: 14, alignItems: "center" },
  startBtnText: { color: "#FFFFFF", fontWeight: "900", fontSize: 15 },
  activeSectionTitle: { color: "#38bdf8", fontSize: 15, fontWeight: "800", marginBottom: 12 },
  emptyCard: { backgroundColor: "#0d1527", padding: 20, borderRadius: 16, alignItems: "center", borderWidth: 1, borderColor: "#1e293b" },
  emptyText: { color: "#64748b", fontSize: 13, textAlign: "center" },
  journeyCard: { backgroundColor: "#0d1527", padding: 16, borderRadius: 16, marginBottom: 12, borderWidth: 1, borderColor: "#1e293b" },
  journeyRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  destText: { color: "#FFFFFF", fontSize: 15, fontWeight: "700", flex: 1, paddingRight: 8 },
  statusBadge: { color: "#38bdf8", fontWeight: "800", fontSize: 12 },
  etaText: { color: "#94a3b8", fontSize: 12, marginTop: 4 },
  checkInBtn: { backgroundColor: "#064e3b", padding: 10, borderRadius: 10, marginTop: 10, alignItems: "center" },
  checkInText: { color: "#34d399", fontWeight: "700" },
  cancelJourneyBtn: { backgroundColor: "#7f1d1d", padding: 10, borderRadius: 10, alignItems: "center" },
  cancelJourneyText: { color: "#fca5a5", fontWeight: "700" },
  retryBtn: { marginTop: 10, backgroundColor: "#1e293b", paddingHorizontal: 16, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: "#334155" },
  retryBtnText: { color: "#38bdf8", fontSize: 12, fontWeight: "700" },
});
