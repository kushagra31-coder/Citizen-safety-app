import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import * as Location from "expo-location";
import { Ionicons } from "@expo/vector-icons";
import {
  OfflineRegionMeta,
  getEffectiveMapConfig,
  getTotalOfflineStorageBytes,
  offlineMapManager,
} from "../src/services/offline-map-manager";
import { Colors, FontFamily, Radii, Spacing, TouchTarget } from "../src/theme/tokens";

export default function OfflineMapsScreen() {
  const router = useRouter();
  const mapConfig = getEffectiveMapConfig();
  const [regions, setRegions] = useState<OfflineRegionMeta[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [currentLocation, setCurrentLocation] = useState<{ longitude: number; latitude: number } | null>(null);
  const [coverageStatus, setCoverageStatus] = useState<{ isCovered: boolean; regionName?: string }>({
    isCovered: false,
  });
  const [activeDownloadingId, setActiveDownloadingId] = useState<string | null>(null);

  const loadData = async () => {
    setIsLoading(true);
    try {
      const list = await offlineMapManager.getRegions();
      setRegions(list);

      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status === "granted") {
        const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        if (loc?.coords) {
          const coords = { longitude: loc.coords.longitude, latitude: loc.coords.latitude };
          setCurrentLocation(coords);
          const cov = await offlineMapManager.isLocationCoveredOffline(coords.longitude, coords.latitude);
          setCoverageStatus(cov);
        }
      }
    } catch (e) {
      console.warn("Failed loading offline regions:", e);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const handleDownload = async (region: OfflineRegionMeta) => {
    setActiveDownloadingId(region.id);
    await offlineMapManager.downloadRegion(region, (updatedMeta) => {
      setRegions((prev) =>
        prev.map((r) => (r.id === updatedMeta.id ? { ...r, ...updatedMeta } : r))
      );
      if (updatedMeta.status === "READY" || updatedMeta.status === "ERROR") {
        setActiveDownloadingId(null);
        if (currentLocation) {
          void offlineMapManager
            .isLocationCoveredOffline(currentLocation.longitude, currentLocation.latitude)
            .then(setCoverageStatus);
        }
      }
    });
  };

  const handleCancel = async (regionId: string) => {
    await offlineMapManager.cancelDownload(regionId);
    setActiveDownloadingId(null);
    void loadData();
  };

  const handleDelete = (region: OfflineRegionMeta) => {
    Alert.alert(
      "Delete offline map",
      `Delete "${region.name}" from local offline storage?`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            await offlineMapManager.deleteRegion(region.id);
            void loadData();
          },
        },
      ]
    );
  };

  const handleDownloadCurrentLocation = async () => {
    if (!currentLocation) {
      Alert.alert("Location needed", "Enable GPS first to cache the 5 km area around you.");
      return;
    }
    const customRegion = offlineMapManager.createCustomLocationRegion(
      currentLocation.longitude,
      currentLocation.latitude,
      "My current area (5 km)"
    );
    setRegions((prev) => [customRegion, ...prev.filter((r) => r.id !== customRegion.id)]);
    void handleDownload(customRegion);
  };

  const totalStorageMB = (getTotalOfflineStorageBytes(regions) / (1024 * 1024)).toFixed(1);

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.headerRow}>
        <TouchableOpacity
          onPress={() => router.back()}
          style={styles.backBtn}
          accessibilityRole="button"
          accessibilityLabel="Go back"
        >
          <Ionicons name="arrow-back" size={20} color={Colors.textPrimary} />
          <Text style={styles.backBtnText}>Back</Text>
        </TouchableOpacity>
        <Text style={styles.title}>Offline map cache</Text>
      </View>

      <Text style={styles.sub}>
        Download vector map regions into local MapLibre storage for use without cellular data.
      </Text>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>{mapConfig.providerName}</Text>
        <Text style={styles.cardSub}>
          {mapConfig.isProductionProvider
            ? "Street-level vector tiles supported for online viewing and offline caching."
            : "Fallback demo style (max zoom 6)."}
        </Text>
      </View>

      <View style={styles.card}>
        <View style={styles.statusRow}>
          <Ionicons
            name={coverageStatus.isCovered ? "checkmark-circle" : "cloud-download-outline"}
            size={22}
            color={coverageStatus.isCovered ? Colors.primary : Colors.warning}
          />
          <View style={{ flex: 1 }}>
            <Text style={styles.cardTitle}>
              {coverageStatus.isCovered
                ? `Cached locally: ${coverageStatus.regionName}`
                : "Not yet cached around your position"}
            </Text>
            <Text style={styles.cardSub}>
              {coverageStatus.isCovered
                ? "Local tiles available when network is lost."
                : currentLocation
                ? "GPS ready. Download your surrounding 5 km area below."
                : "Acquiring GPS position..."}
            </Text>
          </View>
        </View>
        <TouchableOpacity
          onPress={() => void handleDownloadCurrentLocation()}
          style={styles.primaryBtn}
          accessibilityRole="button"
          accessibilityLabel="Download 5 km map area around current location"
        >
          <Ionicons name="download-outline" size={18} color={Colors.textOnPrimary} />
          <Text style={styles.primaryBtnText}>Download 5 km around me</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.metricsRow}>
        <View style={styles.metricCard}>
          <Text style={styles.metricVal}>{totalStorageMB} MB</Text>
          <Text style={styles.cardSub}>Storage used</Text>
        </View>
        <View style={styles.metricCard}>
          <Text style={styles.metricVal}>{regions.filter((r) => r.status === "READY").length}</Text>
          <Text style={styles.cardSub}>Saved regions</Text>
        </View>
      </View>

      <Text style={styles.sectionHeader}>Available regions</Text>
      {isLoading ? (
        <ActivityIndicator size="small" color={Colors.primary} />
      ) : (
        regions.map((region) => {
          const isDownloading = region.status === "DOWNLOADING";
          const isReady = region.status === "READY";
          const isError = region.status === "ERROR";

          return (
            <View key={region.id} style={styles.card}>
              <View style={styles.rowBetween}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardTitle}>{region.name}</Text>
                  <Text style={styles.cardSub}>{region.description}</Text>
                </View>
                <Text style={[styles.badge, isReady ? styles.badgeOk : styles.badgeWarn]}>
                  {isReady ? "Saved" : isDownloading ? `${region.progressPercentage}%` : isError ? "Error" : "Available"}
                </Text>
              </View>
              {isError && region.error ? <Text style={styles.errorText}>{region.error}</Text> : null}
              {isDownloading ? (
                <TouchableOpacity onPress={() => void handleCancel(region.id)} style={styles.secondaryBtn}>
                  <Text style={styles.secondaryBtnText}>Cancel</Text>
                </TouchableOpacity>
              ) : isReady ? (
                <TouchableOpacity onPress={() => handleDelete(region)} style={styles.secondaryBtn}>
                  <Ionicons name="trash-outline" size={16} color={Colors.emergency} />
                  <Text style={[styles.secondaryBtnText, { color: Colors.emergency }]}>Delete pack</Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  onPress={() => void handleDownload(region)}
                  disabled={activeDownloadingId !== null}
                  style={styles.primaryBtn}
                >
                  <Text style={styles.primaryBtnText}>Download</Text>
                </TouchableOpacity>
              )}
            </View>
          );
        })
      )}

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Attribution and licensing</Text>
        <Text style={styles.cardSub}>
          {mapConfig.attribution} — Open Database License (ODbL). Rendered natively with MapLibre SQLite storage.
        </Text>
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
    gap: Spacing.md,
  },
  headerRow: { flexDirection: "row", alignItems: "center", gap: Spacing.md },
  backBtn: {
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
  backBtnText: { color: Colors.textPrimary, fontSize: 13, fontWeight: "700" },
  title: {
    color: Colors.textPrimary,
    fontSize: 22,
    fontWeight: "800",
    fontFamily: FontFamily.heading,
  },
  sub: { color: Colors.textSecondary, fontSize: 13 },
  card: {
    backgroundColor: Colors.surfaceMuted,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: Radii.card,
    padding: Spacing.lg,
    gap: Spacing.sm,
  },
  cardTitle: { color: Colors.textPrimary, fontSize: 15, fontWeight: "700" },
  cardSub: { color: Colors.textSecondary, fontSize: 12, lineHeight: 17 },
  statusRow: { flexDirection: "row", alignItems: "center", gap: Spacing.sm },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: Spacing.sm },
  metricsRow: { flexDirection: "row", gap: Spacing.sm },
  metricCard: {
    flex: 1,
    backgroundColor: Colors.surfaceMuted,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: Radii.card,
    padding: Spacing.md,
    alignItems: "center",
  },
  metricVal: { color: Colors.primary, fontSize: 20, fontWeight: "800" },
  sectionHeader: { color: Colors.textPrimary, fontSize: 16, fontWeight: "700" },
  badge: {
    paddingHorizontal: Spacing.sm,
    paddingVertical: 3,
    borderRadius: Radii.pill,
    fontSize: 11,
    fontWeight: "700",
    overflow: "hidden",
  },
  badgeOk: { color: Colors.primary, backgroundColor: Colors.primarySoft },
  badgeWarn: { color: Colors.warning, backgroundColor: Colors.warningSoft },
  errorText: { color: Colors.warning, fontSize: 12 },
  primaryBtn: {
    minHeight: TouchTarget.min,
    borderRadius: Radii.control,
    backgroundColor: Colors.primary,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: Spacing.xs,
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
    gap: Spacing.xs,
  },
  secondaryBtnText: { color: Colors.textPrimary, fontSize: 13, fontWeight: "700" },
});
