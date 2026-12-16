import React, { useRef, useMemo, useEffect, useState } from "react";
import { View, StyleSheet, Platform, Text, TouchableOpacity } from "react-native";
import { getEffectiveMapConfig, offlineMapManager } from "../services/offline-map-manager";
import { TrailPoint, calculateTrailDistanceKm } from "../services/location-trail";
import type { SafetyHazardReport } from "../services/safety-radar";

import {
  Map,
  Camera,
  GeoJSONSource,
  Layer,
  Marker,
  type CameraRef,
} from "@maplibre/maplibre-react-native";

interface SafetyMapProps {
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
}

export const SafetyMap: React.FC<SafetyMapProps> = ({
  latitude,
  longitude,
  accuracy = 12,
  locationTrail = [],
  routeCoordinates = [],
  routeColor = "#10b981",
  destination = null,
  safetyZones = [],
  isSosActive = false,
  height = 280,
  onOpenMapManager,
  onSendLocation,
}) => {
  const mapConfig = useMemo(() => getEffectiveMapConfig(), []);
  const cameraRef = useRef<CameraRef>(null);
  const hasCenteredOnGpsRef = useRef(false);
  const [mapLoadError, setMapLoadError] = useState(false);
  const [offlineStatus, setOfflineStatus] = useState<{ isCovered: boolean; regionName?: string }>({
    isCovered: false,
  });

  const hasCoords = typeof latitude === "number" && typeof longitude === "number" && !isNaN(latitude) && !isNaN(longitude);
  // GeoJSON standard: [longitude, latitude]
  const userLngLat: [number, number] = useMemo(() => {
    if (hasCoords) return [longitude as number, latitude as number];
    return [77.209, 28.6139]; // default initial center while acquiring GPS
  }, [latitude, longitude, hasCoords]);

  // Smoothly center camera once real GPS lock arrives or destination changes
  useEffect(() => {
    if (Platform.OS === "web") return;
    if (destination && typeof destination.latitude === "number" && typeof destination.longitude === "number") {
      const midLng = hasCoords ? (userLngLat[0] + destination.longitude) / 2 : destination.longitude;
      const midLat = hasCoords ? (userLngLat[1] + destination.latitude) / 2 : destination.latitude;
      cameraRef.current?.easeTo({
        center: [midLng, midLat],
        zoom: 13,
        duration: 500,
      });
      return;
    }
    if (hasCoords && !hasCenteredOnGpsRef.current) {
      hasCenteredOnGpsRef.current = true;
      cameraRef.current?.easeTo({
        center: [longitude as number, latitude as number],
        zoom: 15,
        duration: 500,
      });
    }
  }, [hasCoords, latitude, longitude, destination, userLngLat]);

  const handleRecenter = () => {
    if (Platform.OS !== "web") {
      cameraRef.current?.easeTo({
        center: userLngLat,
        zoom: 15,
        duration: 450,
      });
    }
  };

  // Check offline coverage whenever coordinates change
  useEffect(() => {
    let isMounted = true;
    if (hasCoords) {
      offlineMapManager.isLocationCoveredOffline(longitude as number, latitude as number).then((res) => {
        if (isMounted) setOfflineStatus(res);
      });
    }
    return () => {
      isMounted = false;
    };
  }, [latitude, longitude, hasCoords]);

  // Build GeoJSON LineString from recorded GPS travelled path in [longitude, latitude] order
  const trailCoords: [number, number][] = useMemo(() => {
    const pts: [number, number][] = locationTrail
      .filter((p) => typeof p.latitude === "number" && typeof p.longitude === "number")
      .map((p) => [p.longitude, p.latitude]);

    if (hasCoords && pts.length > 0) {
      const last = pts[pts.length - 1];
      if (last[0] !== userLngLat[0] || last[1] !== userLngLat[1]) {
        pts.push(userLngLat);
      }
    }
    return pts;
  }, [locationTrail, hasCoords, userLngLat]);

  const trailGeoJSON = useMemo(() => {
    const coordinates = trailCoords.length >= 2 ? trailCoords : [userLngLat, userLngLat];
    return {
      type: "FeatureCollection" as const,
      features: [
        {
          type: "Feature" as const,
          geometry: {
            type: "LineString" as const,
            coordinates,
          },
          properties: {
            color: isSosActive ? "#ef4444" : "#38bdf8",
          },
        },
      ],
    };
  }, [trailCoords, userLngLat, isSosActive]);

  const routeGeoJSON = useMemo(() => {
    const coords =
      routeCoordinates.length >= 2
        ? routeCoordinates.map((p) => [p.longitude, p.latitude] as [number, number])
        : [userLngLat, userLngLat];
    return {
      type: "FeatureCollection" as const,
      features: [
        {
          type: "Feature" as const,
          geometry: {
            type: "LineString" as const,
            coordinates: coords,
          },
          properties: {
            color: routeColor,
          },
        },
      ],
    };
  }, [routeCoordinates, routeColor, userLngLat]);

  const trailDistanceKm = useMemo(() => calculateTrailDistanceKm(locationTrail), [locationTrail]);
  const startCoord = trailCoords.length >= 2 ? trailCoords[0] : null;

  // Render Web platform fallback
  if (Platform.OS === "web" || !Map) {
    return (
      <View style={[styles.container, { height }]}>
        <View style={styles.webFallbackContainer}>
          <Text style={styles.webFallbackTitle}>🗺️ Citizen Safety Live Location & Trace</Text>
          <Text style={styles.webFallbackSub}>
            Native MapLibre street map active on Android & iOS ({mapConfig.providerName}).
          </Text>
          <View style={styles.webCoordsBadge}>
            <Text style={styles.webCoordsText}>
              {hasCoords
                ? `📍 GPS: ${latitude?.toFixed(4)}, ${longitude?.toFixed(4)} (±${accuracy}m)`
                : "📍 GPS: Locating Device..."}
            </Text>
          </View>
          <Text style={styles.webOfflineNotice}>
            🧭 Travelled Trace: {locationTrail.length} pts • {trailDistanceKm.toFixed(2)} km
          </Text>
        </View>

        <View style={styles.badgeOverlay}>
          <Text style={styles.badgeText}>
            {isSosActive ? "🚨 SOS ACTIVE" : offlineStatus.isCovered ? "🟢 OFFLINE READY" : "🗺️ LIVE TRACE"}
          </Text>
        </View>

        <View style={styles.attributionBadge}>
          <Text style={styles.attributionText}>{mapConfig.attribution}</Text>
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.container, { height }]}>
      <Map
        style={styles.map}
        mapStyle={mapConfig.styleUrl}
        logo={false}
        attribution={false}
        compass={true}
        compassPosition={{ top: 8, right: 8 }}
        onDidFinishLoadingMap={() => setMapLoadError(false)}
        onDidFailLoadingMap={() => setMapLoadError(true)}
      >
        <Camera
          ref={cameraRef}
          initialViewState={{
            center: userLngLat,
            zoom: 15,
          }}
        />

        {/* Planned Safe/Fast Route Polyline */}
        {routeCoordinates.length >= 2 && (
          <GeoJSONSource id="planned-route-source" data={routeGeoJSON}>
            <Layer
              id="planned-route-layer"
              type="line"
              style={{
                lineColor: ["get", "color"],
                lineWidth: 4,
                lineOpacity: 0.85,
                lineDasharray: [2, 1.5],
                lineCap: "round",
                lineJoin: "round",
              }}
            />
          </GeoJSONSource>
        )}

        {/* Travelled Location Trace Polyline */}
        {trailCoords.length >= 2 && (
          <GeoJSONSource id="travelled-trace-source" data={trailGeoJSON}>
            <Layer
              id="travelled-trace-layer"
              type="line"
              style={{
                lineColor: ["get", "color"],
                lineWidth: 4.5,
                lineOpacity: 0.92,
                lineCap: "round",
                lineJoin: "round",
              }}
            />
          </GeoJSONSource>
        )}

        {/* Trace Start Point Marker */}
        {startCoord && (
          <Marker id="trail-start-pin" lngLat={startCoord}>
            <View style={styles.startPin}>
              <Text style={styles.startPinText}>S</Text>
            </View>
          </Marker>
        )}

        {/* Community Safety Zones & Hazards */}
        {safetyZones.slice(0, 15).map((zone) => (
          <Marker key={`zone-${zone.id}`} id={`zone-${zone.id}`} lngLat={[zone.longitude, zone.latitude]}>
            <View style={[styles.zonePin, zone.severity === "SAFE" ? styles.zonePinSafe : styles.zonePinRisk]}>
              <Text style={styles.zonePinText}>{zone.severity === "SAFE" ? "🛡️" : "🚨"}</Text>
            </View>
          </Marker>
        ))}

        {/* Route Destination Marker */}
        {destination && (
          <Marker id="route-dest-pin" lngLat={[destination.longitude, destination.latitude]}>
            <View style={styles.destPin}>
              <Text style={styles.destPinText}>D</Text>
            </View>
          </Marker>
        )}

        {/* Live User Pulsing Location Marker */}
        {hasCoords && (
          <Marker id="user-location-pulse" lngLat={userLngLat}>
            <View style={[styles.pulsePin, isSosActive && styles.pulsePinSos]}>
              <View style={styles.innerDot} />
            </View>
          </Marker>
        )}
      </Map>

      {/* Top Left Status / Offline Manager Pill */}
      <View style={styles.badgeOverlay}>
        <TouchableOpacity activeOpacity={0.8} onPress={onOpenMapManager}>
          <Text style={[styles.badgeText, isSosActive && styles.badgeTextSos]}>
            {isSosActive
              ? "🚨 SOS ACTIVE • TRACE ON"
              : offlineStatus.isCovered
              ? `🟢 OFFLINE: ${offlineStatus.regionName}`
              : "🗺️ OFFLINE MAPS ⚙️"}
          </Text>
        </TouchableOpacity>
      </View>

      {!hasCoords && (
        <View style={styles.gpsAcquiringPill}>
          <Text style={styles.gpsAcquiringText}>📡 Acquiring device GPS lock...</Text>
        </View>
      )}

      {/* Bottom Left Travelled Trace Pill + Recenter / Send Controls */}
      <View style={styles.bottomLeftOverlay}>
        <View style={styles.tracePill}>
          <Text style={styles.tracePillText}>
            🧭 {trailDistanceKm.toFixed(2)} km ({locationTrail.length} pts)
          </Text>
        </View>
        {hasCoords && (
          <TouchableOpacity activeOpacity={0.8} onPress={handleRecenter} style={styles.recenterBtn}>
            <Text style={styles.recenterBtnText}>🎯 Center</Text>
          </TouchableOpacity>
        )}
        {onSendLocation && (
          <TouchableOpacity activeOpacity={0.8} onPress={onSendLocation} style={styles.sendLocBtn}>
            <Text style={styles.sendLocBtnText}>📤 Send</Text>
          </TouchableOpacity>
        )}
      </View>

      {mapLoadError && !offlineStatus.isCovered && (
        <View style={styles.errorToast}>
          <Text style={styles.errorToastText}>
            ⚠️ Map tiles offline — check internet or download region
          </Text>
        </View>
      )}

      {/* Attribution */}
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
  map: {
    flex: 1,
  },
  startPin: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: "#0284c7",
    borderWidth: 2,
    borderColor: "#ffffff",
    alignItems: "center",
    justifyContent: "center",
  },
  startPinText: {
    color: "#ffffff",
    fontSize: 10,
    fontWeight: "900",
  },
  destPin: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: "#be185d",
    borderWidth: 2,
    borderColor: "#ffffff",
    alignItems: "center",
    justifyContent: "center",
  },
  destPinText: {
    color: "#ffffff",
    fontSize: 11,
    fontWeight: "900",
  },
  zonePin: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: "#ffffff",
    alignItems: "center",
    justifyContent: "center",
  },
  zonePinSafe: {
    backgroundColor: "#065f46",
  },
  zonePinRisk: {
    backgroundColor: "#991b1b",
  },
  zonePinText: {
    fontSize: 11,
  },
  gpsAcquiringPill: {
    position: "absolute",
    top: 10,
    right: 46,
    backgroundColor: "rgba(120, 53, 15, 0.92)",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    zIndex: 10,
  },
  gpsAcquiringText: {
    color: "#fde68a",
    fontSize: 10,
    fontWeight: "800",
  },
  pulsePin: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: "rgba(56, 189, 248, 0.35)",
    borderWidth: 2.5,
    borderColor: "#38bdf8",
    alignItems: "center",
    justifyContent: "center",
  },
  pulsePinSos: {
    backgroundColor: "rgba(239, 68, 68, 0.45)",
    borderColor: "#ef4444",
  },
  innerDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: "#FFFFFF",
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
  bottomLeftOverlay: {
    position: "absolute",
    bottom: 24,
    left: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    zIndex: 10,
  },
  tracePill: {
    backgroundColor: "rgba(13, 21, 39, 0.92)",
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#1e3a8a",
  },
  tracePillText: {
    color: "#e2e8f0",
    fontSize: 10,
    fontWeight: "800",
  },
  recenterBtn: {
    backgroundColor: "rgba(15, 23, 42, 0.92)",
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#334155",
  },
  recenterBtnText: {
    color: "#38bdf8",
    fontSize: 10,
    fontWeight: "800",
  },
  sendLocBtn: {
    backgroundColor: "#15803d",
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
  },
  sendLocBtnText: {
    color: "#ffffff",
    fontSize: 10,
    fontWeight: "800",
  },
  errorToast: {
    position: "absolute",
    top: 42,
    left: 10,
    right: 10,
    backgroundColor: "rgba(120, 53, 15, 0.92)",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    zIndex: 10,
  },
  errorToastText: {
    color: "#fef3c7",
    fontSize: 10,
    fontWeight: "700",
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
  },
});
