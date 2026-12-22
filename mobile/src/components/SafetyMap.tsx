import React, { useMemo, useEffect, useState } from "react";
import { View, StyleSheet, Text, TouchableOpacity } from "react-native";
import { getEffectiveMapConfig, offlineMapManager } from "../services/offline-map-manager";
import { TrailPoint, calculateTrailDistanceKm } from "../services/location-trail";
import type { SafetyHazardReport } from "../services/safety-radar";

export interface SafetyMapProps {
  latitude?: number | null;
  longitude?: number | null;
  accuracy?: number;
  locationTrail?: TrailPoint[];
  routeCoordinates?: Array<{ latitude: number; longitude: number }>;
  routeColor?: string;
  destination?: { latitude: number; longitude: number; label?: string } | null;
  safetyZones?: SafetyHazardReport[];
  isSosActive?: boolean;
  height?: number;
  onOpenMapManager?: () => void;
  onSendLocation?: () => void;
  onInteractionChange?: (interacting: boolean) => void;
}

/**
 * Web-safe SafetyMap fallback.
 * Native iOS/Android builds resolve SafetyMap.native.tsx (MapLibre GL) automatically via Metro.
 */
export const SafetyMap: React.FC<SafetyMapProps> = ({
  latitude,
  longitude,
  accuracy = 12,
  locationTrail = [],
  routeCoordinates = [],
  destination = null,
  safetyZones = [],
  isSosActive = false,
  height = 280,
  onOpenMapManager,
  onSendLocation,
}) => {
  const mapConfig = useMemo(() => getEffectiveMapConfig(), []);
  const [offlineStatus, setOfflineStatus] = useState<{ isCovered: boolean; regionName?: string }>({
    isCovered: false,
  });

  const hasCoords =
    typeof latitude === "number" &&
    typeof longitude === "number" &&
    !isNaN(latitude) &&
    !isNaN(longitude);

  useEffect(() => {
    let isMounted = true;
    if (hasCoords) {
      offlineMapManager
        .isLocationCoveredOffline(longitude as number, latitude as number)
        .then((res) => {
          if (isMounted) setOfflineStatus(res);
        });
    }
    return () => {
      isMounted = false;
    };
  }, [latitude, longitude, hasCoords]);

  const trailDistanceKm = useMemo(
    () => calculateTrailDistanceKm(locationTrail),
    [locationTrail]
  );

  return (
    <View style={[styles.container, { height }]}>
      <View style={styles.webFallbackContainer}>
        <Text style={styles.webFallbackTitle}>🗺️ Citizen Safety Live Location & Trace</Text>
        <Text style={styles.webFallbackSub}>
          Native MapLibre street map renders on Android & iOS ({mapConfig.providerName}).
        </Text>
        <View style={styles.webCoordsBadge}>
          <Text style={styles.webCoordsText}>
            {hasCoords
              ? `📍 GPS: ${latitude?.toFixed(4)}, ${longitude?.toFixed(4)} (±${Math.round(accuracy)}m)`
              : "📍 GPS: Locating Device..."}
          </Text>
        </View>
        <Text style={styles.webOfflineNotice}>
          🧭 Travelled Trace: {locationTrail.length} pts • {trailDistanceKm.toFixed(2)} km
          {routeCoordinates.length >= 2 ? ` • Route: ${routeCoordinates.length} pts` : ""}
          {safetyZones.length > 0 ? ` • Zones: ${safetyZones.length}` : ""}
          {destination ? ` • Dest: ${destination.label || `${destination.latitude.toFixed(3)}, ${destination.longitude.toFixed(3)}`}` : ""}
        </Text>

        {onSendLocation && (
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={onSendLocation}
            style={styles.sendLocBtn}
          >
            <Text style={styles.sendLocBtnText}>📤 Send Location & Trace</Text>
          </TouchableOpacity>
        )}
      </View>

      <View style={styles.badgeOverlay}>
        <TouchableOpacity activeOpacity={0.8} onPress={onOpenMapManager}>
          <Text style={[styles.badgeText, isSosActive && styles.badgeTextSos]}>
            {isSosActive
              ? "🚨 SOS ACTIVE"
              : offlineStatus.isCovered
              ? `🟢 OFFLINE: ${offlineStatus.regionName}`
              : "🗺️ LIVE TRACE"}
          </Text>
        </TouchableOpacity>
      </View>

      <View style={styles.attributionBadge}>
        <Text style={styles.attributionText}>{mapConfig.attribution}</Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    width: "100%",
    borderRadius: 20,
    overflow: "hidden",
    borderWidth: 1.5,
    borderColor: "#1e3a8a",
    backgroundColor: "#080d1a",
    position: "relative",
  },
  badgeOverlay: {
    position: "absolute",
    top: 10,
    left: 10,
    backgroundColor: "rgba(13, 21, 39, 0.92)",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#38bdf8",
    zIndex: 10,
  },
  badgeText: {
    color: "#38bdf8",
    fontSize: 10,
    fontWeight: "900",
    letterSpacing: 0.5,
  },
  badgeTextSos: {
    color: "#ef4444",
  },
  attributionBadge: {
    position: "absolute",
    bottom: 6,
    right: 8,
    backgroundColor: "rgba(8, 13, 26, 0.85)",
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 4,
    zIndex: 10,
  },
  attributionText: {
    color: "#94a3b8",
    fontSize: 9,
    fontWeight: "600",
  },
  webFallbackContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 20,
    backgroundColor: "#091124",
  },
  webFallbackTitle: {
    color: "#ec4899",
    fontWeight: "800",
    fontSize: 15,
    marginBottom: 6,
  },
  webFallbackSub: {
    color: "#94a3b8",
    fontSize: 12,
    textAlign: "center",
    marginBottom: 10,
  },
  webCoordsBadge: {
    backgroundColor: "#0d1b38",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#1e3a8a",
    marginBottom: 8,
  },
  webCoordsText: {
    color: "#38bdf8",
    fontSize: 11,
    fontWeight: "700",
  },
  webOfflineNotice: {
    color: "#34d399",
    fontSize: 11,
    fontWeight: "700",
    marginBottom: 10,
  },
  sendLocBtn: {
    backgroundColor: "#15803d",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
  },
  sendLocBtnText: {
    color: "#ffffff",
    fontSize: 11,
    fontWeight: "800",
  },
});
