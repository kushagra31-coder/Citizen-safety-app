import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import * as Location from "expo-location";
import { Ionicons } from "@expo/vector-icons";
import {
  cancelJourneyAPI,
  checkInJourneyAPI,
  createJourneyAPI,
  fetchGuardiansAPI,
  fetchJourneysAPI,
} from "../../src/services/api";
import { SafetyMap } from "../../src/components/SafetyMap";
import { ReportHazardModal } from "../../src/components/ReportHazardModal";
import {
  SafeRouteOption,
  SafetyHazardReport,
  safetyRadarService,
} from "../../src/services/safety-radar";
import {
  EmergencyContact,
  emergencyContactsService,
  sendSMSToPhones,
  sendWhatsAppToPhone,
} from "../../src/services/emergency-contacts";
import { locationTrailService, TrailPoint } from "../../src/services/location-trail";
import { sosDiagnostics } from "../../src/services/sos-diagnostics";
import { useAuth } from "../../src/context/AuthContext";
import { generateSecureUUID } from "../../src/utils/uuid";
import { validateSafeText } from "../../src/utils/validation";
import { Colors, FontFamily, Radii, Spacing, TouchTarget } from "../../src/theme/tokens";

interface SelectableGuardian {
  key: string;
  guardianId?: string;
  name: string;
  phone: string;
  isLinkedAccount: boolean;
}

export default function JourneyScreen() {
  const router = useRouter();
  const { isDemoSession } = useAuth();
  const [destination, setDestination] = useState("");
  const [etaMinutes, setEtaMinutes] = useState("25");
  const [selectedGuardianKey, setSelectedGuardianKey] = useState<string>("");
  const [contacts, setContacts] = useState<EmergencyContact[]>([]);
  const [linkedGuardians, setLinkedGuardians] = useState<any[]>([]);
  const [safetyZones, setSafetyZones] = useState<SafetyHazardReport[]>([]);
  const [showDemoHazards, setShowDemoHazards] = useState(
    sosDiagnostics.getSnapshot().showDemoHazards
  );
  const [locationTrail, setLocationTrail] = useState<TrailPoint[]>([]);
  const [journeys, setJourneys] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRouting, setIsRouting] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [location, setLocation] = useState<{ latitude: number; longitude: number } | null>(null);
  const [destCoord, setDestCoord] = useState<{
    latitude: number;
    longitude: number;
    label: string;
  } | null>(null);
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
    if (isDemoSession) {
      setJourneys([]);
      setLinkedGuardians([]);
      setFetchError("Demo session — cloud journey sync disabled.");
      setIsLoading(false);
      return;
    }
    try {
      const [list, linked] = await Promise.all([fetchJourneysAPI(), fetchGuardiansAPI()]);
      setJourneys(Array.isArray(list) ? list : []);
      setLinkedGuardians(Array.isArray(linked) ? linked : []);
    } catch (e: any) {
      setFetchError(e?.message || "Could not connect to backend.");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    void loadJourneysAndGuardians();
    const unsubContacts = emergencyContactsService.subscribe(setContacts);
    const unsubTrail = locationTrailService.subscribe(setLocationTrail);
    const unsubDiag = sosDiagnostics.subscribe((snap) => {
      setShowDemoHazards(snap.showDemoHazards);
    });

    let sub: Location.LocationSubscription | null = null;
    let isMounted = true;

    // Seed from real last-known stored GPS (never hard-coded Delhi)
    void locationTrailService.getLastKnownStoredPoint().then((stored) => {
      if (stored && isMounted) {
        setLocation((prev) => prev ?? { latitude: stored.latitude, longitude: stored.longitude });
      }
    });

    const initGps = async () => {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status === "granted" && isMounted) {
          const initial = await Location.getCurrentPositionAsync({
            accuracy: Location.Accuracy.Balanced,
          });
          if (initial?.coords && isMounted) {
            setLocation(initial.coords);
          }
          sub = await Location.watchPositionAsync(
            { accuracy: Location.Accuracy.Balanced, distanceInterval: 15, timeInterval: 8000 },
            (pos) => {
              if (isMounted && pos?.coords) setLocation(pos.coords);
            }
          );
        }
      } catch {
        // Leave location null until real GPS is acquired
      }
    };

    void initGps();
    return () => {
      isMounted = false;
      unsubContacts();
      unsubTrail();
      unsubDiag();
      sub?.remove();
    };
  }, [isDemoSession]);

  useEffect(() => {
    let active = true;
    void safetyRadarService
      .syncCommunityHazardsFromBackend(location?.latitude, location?.longitude, {
        includeDemo: showDemoHazards,
      })
      .then((zones) => {
        if (active) setSafetyZones(zones);
      });
    return () => {
      active = false;
    };
  }, [location?.latitude, location?.longitude, showDemoHazards]);

  const selectableGuardians: SelectableGuardian[] = useMemo(() => {
    const items: SelectableGuardian[] = [];
    for (const g of linkedGuardians) {
      if (g.status && g.status !== "accepted") continue;
      items.push({
        key: `linked:${g.guardian_id || g.id}`,
        guardianId: String(g.guardian_id || g.id),
        name: g.display_name || "Linked guardian",
        phone: g.phone_number || "",
        isLinkedAccount: true,
      });
    }
    for (const c of contacts) {
      if (c.isSelf || c.status !== "Consented") continue;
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
    if (
      selectableGuardians.length > 0 &&
      !selectableGuardians.some((g) => g.key === selectedGuardianKey)
    ) {
      setSelectedGuardianKey(selectableGuardians[0].key);
    }
  }, [selectableGuardians, selectedGuardianKey]);

  const routeOptions: SafeRouteOption[] = useMemo(() => {
    if (!location) return [];
    return safetyRadarService.getSafeRouteOptions(
      location.latitude,
      location.longitude,
      destCoord?.label || destination.trim() || "Destination",
      {
        destLat: destCoord?.latitude,
        destLon: destCoord?.longitude,
        hazards: safetyZones,
        roadPoints: roadRoute?.points,
        roadDistanceKm: roadRoute?.distanceKm,
        roadDurationMinutes: roadRoute?.durationMinutes,
      }
    );
  }, [location, destCoord, destination, safetyZones, roadRoute]);

  const activeRoute = routeOptions.find((r) => r.type === routeType) || routeOptions[0];
  const safeOption = routeOptions.find((r) => r.type === "SAFEST");
  const fastOption = routeOptions.find((r) => r.type === "FASTEST");

  const handleFindRoute = async () => {
    if (!location) {
      Alert.alert(
        "Location acquiring",
        "Waiting for a real GPS fix before calculating a route."
      );
      return;
    }
    const check = validateSafeText(destination, "Destination", { minLen: 2, maxLen: 160 });
    if (!check.valid) {
      Alert.alert("Invalid destination", check.error || "Enter a valid destination.");
      return;
    }
    setIsRouting(true);
    try {
      const geo = await safetyRadarService.geocodeDestination(
        check.normalized,
        location.latitude,
        location.longitude
      );
      if (!geo) {
        Alert.alert(
          "Place not found",
          "Could not geocode that destination. Check spelling or network connection."
        );
        return;
      }
      setDestCoord({ latitude: geo.latitude, longitude: geo.longitude, label: geo.displayName });
      const [road, zones] = await Promise.all([
        safetyRadarService.fetchRoadRoute(
          location.latitude,
          location.longitude,
          geo.latitude,
          geo.longitude
        ),
        safetyRadarService.syncCommunityHazardsFromBackend(geo.latitude, geo.longitude, {
          includeDemo: showDemoHazards,
        }),
      ]);
      setRoadRoute(road);
      setSafetyZones(zones);
      setEtaMinutes(String(Math.max(5, road.durationMinutes)));
    } finally {
      setIsRouting(false);
    }
  };

  const handleStartJourney = async () => {
    if (isDemoSession) {
      Alert.alert("Demo mode", "Starting a cloud-synced journey requires a real signed-in account.");
      return;
    }
    const destCheck = validateSafeText(destination, "Destination", { minLen: 2, maxLen: 160 });
    if (!destCheck.valid) {
      Alert.alert("Destination required", destCheck.error || "Enter where you are travelling.");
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
    const shareMsg = `Citizen Safety journey started to ${destCheck.normalized} (ETA ${parsedEta} min).\nCurrent location: ${locLink}`;

    if (res) {
      Alert.alert(
        "Journey started",
        `Saved for ${destCheck.normalized} (ETA ${parsedEta} min). Notify ${chosenGuardian?.name || "your guardian"} via SMS or WhatsApp?`,
        [
          { text: "Done", style: "cancel" },
          ...(chosenGuardian?.phone && chosenGuardian.phone.replace(/\D/g, "").length >= 10
            ? [
                { text: "WhatsApp", onPress: () => void sendWhatsAppToPhone(chosenGuardian.phone, shareMsg) },
                { text: "Sends real SMS", onPress: () => void sendSMSToPhones([chosenGuardian.phone], shareMsg) },
              ]
            : []),
        ]
      );
      void loadJourneysAndGuardians();
    } else {
      Alert.alert("Journey save failed", "Could not save journey to server. Check backend health in Diagnostics.");
    }
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      scrollEnabled={!mapInteracting}
    >
      <Text style={styles.title}>Safe journey</Text>
      <Text style={styles.sub}>
        Plan a route, set an ETA, and check in safely with your guardians.
      </Text>

      <SafetyMap
        latitude={location?.latitude ?? null}
        longitude={location?.longitude ?? null}
        locationTrail={locationTrail}
        routeCoordinates={activeRoute?.waypoints ?? []}
        routeColor={routeType === "SAFEST" ? Colors.primary : Colors.warning}
        destination={destCoord}
        safetyZones={safetyZones}
        height={260}
        onOpenMapManager={() => router.push("/offline-maps" as any)}
        onInteractionChange={setMapInteracting}
      />

      <View style={styles.inlineRow}>
        <TouchableOpacity
          onPress={() => setShowHazardModal(true)}
          style={[styles.secondaryBtn, { flex: 1 }]}
          accessibilityRole="button"
          accessibilityLabel="Pin safety observation on map"
        >
          <Ionicons name="pin-outline" size={16} color={Colors.primary} />
          <Text style={styles.secondaryBtnText}>Pin zone ({safetyZones.length})</Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={async () => {
            const synced = await safetyRadarService.syncCommunityHazardsFromBackend(
              location?.latitude,
              location?.longitude,
              { includeDemo: showDemoHazards }
            );
            setSafetyZones(synced);
          }}
          style={styles.secondaryBtn}
          accessibilityRole="button"
          accessibilityLabel="Sync community zones"
        >
          <Ionicons name="refresh-outline" size={16} color={Colors.textPrimary} />
          <Text style={styles.secondaryBtnText}>Sync</Text>
        </TouchableOpacity>
      </View>

      {safeOption && fastOption ? (
        <View style={styles.inlineRow}>
          <TouchableOpacity
            onPress={() => setRouteType("SAFEST")}
            style={[styles.routeCard, routeType === "SAFEST" && styles.routeCardSelected]}
            accessibilityRole="button"
            accessibilityState={{ selected: routeType === "SAFEST" }}
          >
            <Ionicons name="shield-checkmark-outline" size={18} color={Colors.primary} />
            <Text style={styles.routeTitle}>Safest route</Text>
            <Text style={styles.routeMeta}>
              {safeOption.safetyScore.toFixed(1)}/10 • {safeOption.durationMinutes} min
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setRouteType("FASTEST")}
            style={[styles.routeCard, routeType === "FASTEST" && styles.routeCardWarn]}
            accessibilityRole="button"
            accessibilityState={{ selected: routeType === "FASTEST" }}
          >
            <Ionicons name="flash-outline" size={18} color={Colors.warning} />
            <Text style={styles.routeTitle}>Fastest route</Text>
            <Text style={styles.routeMeta}>
              {fastOption.safetyScore.toFixed(1)}/10 • {fastOption.durationMinutes} min
            </Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {/* Form card */}
      <View style={styles.card}>
        <Text style={styles.label}>Destination</Text>
        <View style={styles.inlineRow}>
          <TextInput
            style={[styles.input, { flex: 1 }]}
            value={destination}
            onChangeText={setDestination}
            placeholder="Search destination or landmark"
            placeholderTextColor={Colors.textSecondary}
          />
          <TouchableOpacity
            onPress={() => void handleFindRoute()}
            disabled={isRouting}
            style={styles.searchBtn}
            accessibilityRole="button"
            accessibilityLabel="Find route to destination"
          >
            <Ionicons name="search-outline" size={20} color={Colors.textOnPrimary} />
          </TouchableOpacity>
        </View>

        <Text style={styles.label}>Estimated arrival (minutes)</Text>
        <View style={styles.inlineRow}>
          {["15", "25", "45"].map((mins) => (
            <TouchableOpacity
              key={mins}
              onPress={() => setEtaMinutes(mins)}
              style={[styles.etaChip, etaMinutes === mins && styles.etaChipActive]}
              accessibilityRole="button"
              accessibilityState={{ selected: etaMinutes === mins }}
            >
              <Text style={[styles.etaText, etaMinutes === mins && styles.etaTextActive]}>
                {mins} min
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <TouchableOpacity
          onPress={() => void handleStartJourney()}
          disabled={isDemoSession}
          style={[styles.primaryBtn, isDemoSession && styles.disabled]}
          accessibilityRole="button"
          accessibilityLabel="Start safe journey"
        >
          <Ionicons name="navigate-outline" size={18} color={Colors.textOnPrimary} />
          <Text style={styles.primaryBtnText}>
            {isDemoSession ? "Disabled in demo mode" : "Start safe journey"}
          </Text>
        </TouchableOpacity>
      </View>

      <Text style={styles.sectionHeader}>Active and recent journeys</Text>
      {isLoading ? (
        <ActivityIndicator size="small" color={Colors.primary} />
      ) : fetchError ? (
        <View style={styles.card}>
          <Text style={styles.cardSub}>{fetchError}</Text>
        </View>
      ) : journeys.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.cardSub}>No journeys recorded yet.</Text>
        </View>
      ) : (
        journeys.map((j) => (
          <View key={j.id} style={styles.card}>
            <Text style={styles.routeTitle}>{j.destination_label || "Journey"}</Text>
            <Text style={styles.cardSub}>
              Status: {j.status} • ETA {j.eta_at ? new Date(j.eta_at).toLocaleTimeString() : "n/a"}
            </Text>
            {j.status === "active" ? (
              <View style={styles.inlineRow}>
                <TouchableOpacity
                  onPress={async () => {
                    const ok = await checkInJourneyAPI(j.id);
                    Alert.alert(ok ? "Checked in" : "Check-in failed", ok ? "Marked safe." : "Could not reach backend.");
                    void loadJourneysAndGuardians();
                  }}
                  style={[styles.primaryBtn, { flex: 1 }]}
                >
                  <Text style={styles.primaryBtnText}>I arrived safely</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={async () => {
                    await cancelJourneyAPI(j.id);
                    void loadJourneysAndGuardians();
                  }}
                  style={styles.secondaryBtn}
                >
                  <Text style={styles.secondaryBtnText}>Cancel</Text>
                </TouchableOpacity>
              </View>
            ) : null}
          </View>
        ))
      )}

      <ReportHazardModal
        visible={showHazardModal}
        onClose={() => setShowHazardModal(false)}
        latitude={location?.latitude ?? null}
        longitude={location?.longitude ?? null}
        onHazardReported={(newHazard) => setSafetyZones((prev) => [newHazard, ...prev])}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: {
    paddingHorizontal: Spacing.lg,
    paddingTop: 52,
    paddingBottom: Spacing.xxl,
    gap: Spacing.md,
  },
  title: {
    color: Colors.textPrimary,
    fontSize: 24,
    fontWeight: "800",
    fontFamily: FontFamily.heading,
  },
  sub: { color: Colors.textSecondary, fontSize: 13 },
  inlineRow: { flexDirection: "row", gap: Spacing.sm, alignItems: "center" },
  card: {
    backgroundColor: Colors.surfaceMuted,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: Radii.card,
    padding: Spacing.lg,
    gap: Spacing.sm,
  },
  cardSub: { color: Colors.textSecondary, fontSize: 12 },
  label: { color: Colors.textSecondary, fontSize: 12, fontWeight: "700" },
  input: {
    minHeight: TouchTarget.min,
    backgroundColor: Colors.backgroundDeep,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: Radii.control,
    paddingHorizontal: Spacing.md,
    color: Colors.textPrimary,
    fontSize: 14,
  },
  searchBtn: {
    width: TouchTarget.min,
    height: TouchTarget.min,
    borderRadius: Radii.control,
    backgroundColor: Colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  routeCard: {
    flex: 1,
    backgroundColor: Colors.surfaceMuted,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: Radii.card,
    padding: Spacing.md,
    gap: 4,
  },
  routeCardSelected: { borderColor: Colors.primary, backgroundColor: Colors.primarySoft },
  routeCardWarn: { borderColor: Colors.warning, backgroundColor: Colors.warningSoft },
  routeTitle: { color: Colors.textPrimary, fontSize: 14, fontWeight: "700" },
  routeMeta: { color: Colors.textSecondary, fontSize: 12 },
  etaChip: {
    flex: 1,
    minHeight: TouchTarget.min,
    borderRadius: Radii.control,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
  etaChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  etaText: { color: Colors.textPrimary, fontSize: 13, fontWeight: "700" },
  etaTextActive: { color: Colors.textOnPrimary },
  primaryBtn: {
    minHeight: TouchTarget.min,
    borderRadius: Radii.control,
    backgroundColor: Colors.primary,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: Spacing.xs,
    paddingHorizontal: Spacing.md,
  },
  primaryBtnText: { color: Colors.textOnPrimary, fontSize: 14, fontWeight: "800" },
  secondaryBtn: {
    minHeight: TouchTarget.min,
    borderRadius: Radii.control,
    backgroundColor: Colors.surfaceMuted,
    borderWidth: 1,
    borderColor: Colors.border,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: Spacing.xs,
    paddingHorizontal: Spacing.md,
  },
  secondaryBtnText: { color: Colors.textPrimary, fontSize: 13, fontWeight: "700" },
  disabled: { opacity: 0.45 },
  sectionHeader: {
    color: Colors.textPrimary,
    fontSize: 16,
    fontWeight: "700",
    fontFamily: FontFamily.heading,
  },
});
