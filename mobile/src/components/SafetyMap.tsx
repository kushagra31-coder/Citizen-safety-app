import React, { useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { getEffectiveMapConfig } from "../services/offline-map-manager";
import { TrailPoint, calculateTrailDistanceKm, isValidCoordinate } from "../services/location-trail";
import type { SafetyHazardReport } from "../services/safety-radar";
import { Colors, FontFamily, Radii, Spacing } from "../theme/tokens";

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
  isOfflineSimulated?: boolean;
  height?: number;
  onOpenMapManager?: () => void;
  onSendLocation?: () => void;
  onInteractionChange?: (interacting: boolean) => void;
}

/**
 * Web-safe SafetyMap fallback. Native builds resolve SafetyMap.native.tsx automatically.
 */
export const SafetyMap: React.FC<SafetyMapProps> = ({
  latitude,
  longitude,
  accuracy = 12,
  locationTrail = [],
  safetyZones = [],
  height = 280,
}) => {
  const mapConfig = useMemo(() => getEffectiveMapConfig(), []);
  const hasCoords = isValidCoordinate(latitude, longitude);
  const trailDistanceKm = useMemo(() => calculateTrailDistanceKm(locationTrail), [locationTrail]);
  const hasDemo = safetyZones.some((z) => z.isDemo);

  return (
    <View style={[styles.container, { height }]}>
      <View style={styles.body}>
        <Ionicons name="map-outline" size={32} color={Colors.primary} />
        <Text style={styles.title}>Live safety map</Text>
        <Text style={styles.sub}>
          Native MapLibre renders on Android and iOS ({mapConfig.providerName}).
        </Text>
        <Text style={styles.meta}>
          {hasCoords ? `GPS ready (±${Math.round(accuracy)}m)` : "Acquiring location..."} •{" "}
          {trailDistanceKm.toFixed(2)} km ({locationTrail.length} pts)
          {hasDemo ? " • Demo pins active" : ""}
        </Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    width: "100%",
    borderRadius: Radii.panel,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: Colors.backgroundDeep,
    overflow: "hidden",
  },
  body: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: Spacing.xl,
    gap: Spacing.sm,
  },
  title: { color: Colors.textPrimary, fontSize: 15, fontWeight: "700", fontFamily: FontFamily.heading },
  sub: { color: Colors.textSecondary, fontSize: 12, textAlign: "center" },
  meta: { color: Colors.primary, fontSize: 12, fontWeight: "600", textAlign: "center" },
});
