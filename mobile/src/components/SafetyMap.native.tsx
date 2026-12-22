import React, { useRef, useMemo, useEffect, useState } from "react";
import { View, StyleSheet, Platform, Text, TouchableOpacity, Modal, SafeAreaView } from "react-native";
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
  type MapRef,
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
  onInteractionChange?: (interacting: boolean) => void;
}

const MIN_MAP_ZOOM = 2;
const MAX_MAP_ZOOM = 19;
const DEFAULT_MAP_ZOOM = 15;
const ZOOM_STEP = 1.5;

export function clampMapZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return DEFAULT_MAP_ZOOM;
  return Math.max(MIN_MAP_ZOOM, Math.min(MAX_MAP_ZOOM, zoom));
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
  height = 310,
  onOpenMapManager,
  onSendLocation,
  onInteractionChange,
}) => {
  const mapConfig = useMemo(() => getEffectiveMapConfig(), []);
  const inlineMapRef = useRef<MapRef>(null);
  const fullMapRef = useRef<MapRef>(null);
  const inlineCameraRef = useRef<CameraRef>(null);
  const fullCameraRef = useRef<CameraRef>(null);
  const hasCenteredOnGpsRef = useRef(false);
  const lastDestinationKeyRef = useRef<string | null>(null);
  const zoomRef = useRef<number>(DEFAULT_MAP_ZOOM);
  const centerRef = useRef<[number, number] | null>(null);

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [mapLoadError, setMapLoadError] = useState(false);
  const [offlineStatus, setOfflineStatus] = useState<{ isCovered: boolean; regionName?: string }>({
    isCovered: false,
  });

  const hasCoords =
    typeof latitude === "number" &&
    typeof longitude === "number" &&
    !isNaN(latitude) &&
    !isNaN(longitude);

  // GeoJSON standard: [longitude, latitude]
  const userLngLat: [number, number] = useMemo(() => {
    if (hasCoords) return [longitude as number, latitude as number];
    return [77.209, 28.6139]; // default initial center while acquiring GPS
  }, [latitude, longitude, hasCoords]);

  const activeCameraRef = isFullscreen ? fullCameraRef : inlineCameraRef;
  const activeMapRef = isFullscreen ? fullMapRef : inlineMapRef;

  // Center once on first GPS lock, and fit bounds once when destination changes — never snap-override user zoom/pan on GPS ticks.
  useEffect(() => {
    if (Platform.OS === "web") return;

    const destKey =
      destination && typeof destination.latitude === "number" && typeof destination.longitude === "number"
        ? `${destination.latitude.toFixed(4)},${destination.longitude.toFixed(4)}`
        : null;

    if (destKey && destKey !== lastDestinationKeyRef.current && destination) {
      lastDestinationKeyRef.current = destKey;
      if (hasCoords) {
        const minLng = Math.min(userLngLat[0], destination.longitude);
        const maxLng = Math.max(userLngLat[0], destination.longitude);
        const minLat = Math.min(userLngLat[1], destination.latitude);
        const maxLat = Math.max(userLngLat[1], destination.latitude);
        if (maxLng - minLng > 0.001 || maxLat - minLat > 0.001) {
          activeCameraRef.current?.fitBounds([minLng, minLat, maxLng, maxLat], {
            padding: { top: 64, right: 72, bottom: 64, left: 48 },
            duration: 500,
          });
          return;
        }
      }
      activeCameraRef.current?.easeTo({
        center: [destination.longitude, destination.latitude],
        zoom: 14,
        duration: 500,
      });
      return;
    }

    if (!destKey) {
      lastDestinationKeyRef.current = null;
    }

    if (hasCoords && !hasCenteredOnGpsRef.current) {
      hasCenteredOnGpsRef.current = true;
      centerRef.current = userLngLat;
      zoomRef.current = DEFAULT_MAP_ZOOM;
      activeCameraRef.current?.easeTo({
        center: userLngLat,
        zoom: DEFAULT_MAP_ZOOM,
        duration: 450,
      });
    }
  }, [hasCoords, destination, userLngLat, activeCameraRef]);

  const handleStepZoom = async (delta: number) => {
    if (Platform.OS === "web") return;
    let currentZoom = zoomRef.current;
    try {
      const queriedZoom = await activeMapRef.current?.getZoom();
      if (typeof queriedZoom === "number" && Number.isFinite(queriedZoom)) {
        currentZoom = queriedZoom;
      }
    } catch {
      // Fallback to last tracked zoomRef
    }
    const nextZoom = clampMapZoom(currentZoom + delta);
    zoomRef.current = nextZoom;
    activeCameraRef.current?.zoomTo(nextZoom, { duration: 220 });
  };

  const handleRecenter = () => {
    if (Platform.OS === "web") return;
    const target = hasCoords ? userLngLat : centerRef.current ?? userLngLat;
    const nextZoom = Math.max(DEFAULT_MAP_ZOOM, zoomRef.current < 11 ? DEFAULT_MAP_ZOOM : zoomRef.current);
    zoomRef.current = nextZoom;
    centerRef.current = target;
    activeCameraRef.current?.easeTo({
      center: target,
      zoom: nextZoom,
      duration: 400,
    });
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

  const renderMapCanvas = (fullscreenMode: boolean) => {
    const mapRefToUse = fullscreenMode ? fullMapRef : inlineMapRef;
    const camRefToUse = fullscreenMode ? fullCameraRef : inlineCameraRef;
    const initialCenter = centerRef.current ?? userLngLat;
    const initialZoom = clampMapZoom(zoomRef.current);

    return (
      <View
        style={fullscreenMode ? styles.fullscreenMapCanvas : [styles.mapCanvas, { height }]}
        onTouchStart={() => {
          if (!fullscreenMode) onInteractionChange?.(true);
        }}
        onTouchEnd={() => {
          if (!fullscreenMode) onInteractionChange?.(false);
        }}
        onTouchCancel={() => {
          if (!fullscreenMode) onInteractionChange?.(false);
        }}
      >
        <Map
          ref={mapRefToUse}
          style={styles.map}
          mapStyle={mapConfig.styleUrl}
          logo={false}
          attribution={false}
          compass={false}
          scaleBar={true}
          scaleBarPosition={{ top: 52, left: 10 }}
          dragPan={true}
          touchZoom={true}
          doubleTapZoom={true}
          doubleTapHoldZoom={true}
          touchRotate={false}
          touchPitch={false}
          onRegionDidChange={(event) => {
            const view = event?.nativeEvent;
            if (typeof view?.zoom === "number" && Number.isFinite(view.zoom)) {
              zoomRef.current = view.zoom;
            }
            if (Array.isArray(view?.center) && view.center.length === 2) {
              centerRef.current = [view.center[0], view.center[1]];
            }
          }}
          onDidFinishLoadingMap={() => setMapLoadError(false)}
          onDidFailLoadingMap={() => setMapLoadError(true)}
        >
          <Camera
            ref={camRefToUse}
            minZoom={MIN_MAP_ZOOM}
            maxZoom={MAX_MAP_ZOOM}
            initialViewState={{
              center: initialCenter,
              zoom: initialZoom,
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
                  lineWidth: 4.5,
                  lineOpacity: 0.9,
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

        {/* Top Left Offline / SOS Status Pill */}
        <View style={styles.badgeOverlay}>
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={onOpenMapManager}
            accessibilityRole="button"
            accessibilityLabel="Manage offline maps"
          >
            <Text style={[styles.badgeText, isSosActive && styles.badgeTextSos]}>
              {isSosActive
                ? "🚨 SOS ACTIVE • LIVE"
                : offlineStatus.isCovered
                ? `🟢 OFFLINE: ${offlineStatus.regionName}`
                : "🗺️ OFFLINE MAPS ⚙️"}
            </Text>
          </TouchableOpacity>
        </View>

        {!hasCoords && (
          <View style={styles.gpsAcquiringPill}>
            <Text style={styles.gpsAcquiringText}>📡 Finding GPS...</Text>
          </View>
        )}

        {/* Large One-Handed Right-Side Zoom & Accessibility Controls */}
        <View style={styles.rightControlsRail}>
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => void handleStepZoom(ZOOM_STEP)}
            style={styles.mapCtrlBtn}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            accessibilityRole="button"
            accessibilityLabel="Zoom in map"
          >
            <Text style={styles.mapCtrlBtnText}>+</Text>
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => void handleStepZoom(-ZOOM_STEP)}
            style={styles.mapCtrlBtn}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            accessibilityRole="button"
            accessibilityLabel="Zoom out map"
          >
            <Text style={styles.mapCtrlBtnText}>−</Text>
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.8}
            onPress={handleRecenter}
            style={[styles.mapCtrlBtn, styles.mapCtrlCenterBtn]}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            accessibilityRole="button"
            accessibilityLabel="Center map on my location"
          >
            <Text style={styles.mapCtrlEmoji}>🎯</Text>
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => setIsFullscreen(!fullscreenMode)}
            style={[styles.mapCtrlBtn, styles.mapCtrlExpandBtn]}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            accessibilityRole="button"
            accessibilityLabel={fullscreenMode ? "Exit full screen map" : "Open full screen map"}
          >
            <Text style={styles.mapCtrlEmoji}>{fullscreenMode ? "✕" : "⛶"}</Text>
          </TouchableOpacity>
        </View>

        {mapLoadError && !offlineStatus.isCovered && (
          <View style={styles.errorToast}>
            <Text style={styles.errorToastText}>
              ⚠️ Map tiles offline — check internet or download region
            </Text>
          </View>
        )}

        {/* Attribution pinned cleanly at bottom-left, clear of right-side zoom buttons */}
        <View style={styles.attributionBadge}>
          <Text style={styles.attributionText}>{mapConfig.attribution}</Text>
        </View>
      </View>
    );
  };

  // Render Web platform fallback
  if (Platform.OS === "web" || !Map) {
    return (
      <View style={[styles.container, { minHeight: height }]}>
        <View style={[styles.webFallbackContainer, { height }]}>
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
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {renderMapCanvas(false)}

      {/* High-Contrast Accessible Footer Bar (Never Overlaps Map or Attribution) */}
      <View style={styles.footerBar}>
        <View style={styles.traceSummaryPill}>
          <Text style={styles.traceSummaryText} numberOfLines={1}>
            🧭 {trailDistanceKm.toFixed(2)} km ({locationTrail.length} pts)
          </Text>
        </View>

        <View style={styles.footerButtons}>
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={handleRecenter}
            style={styles.footerActionBtn}
            accessibilityRole="button"
            accessibilityLabel="Center on my location"
          >
            <Text style={styles.footerActionText}>🎯 My Spot</Text>
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => setIsFullscreen(true)}
            style={[styles.footerActionBtn, styles.footerFullMapBtn]}
            accessibilityRole="button"
            accessibilityLabel="Open full screen map"
          >
            <Text style={styles.footerFullMapText}>⛶ Full Map</Text>
          </TouchableOpacity>

          {onSendLocation && (
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={onSendLocation}
              style={[styles.footerActionBtn, styles.footerSendBtn]}
              accessibilityRole="button"
              accessibilityLabel="Send my location"
            >
              <Text style={styles.footerSendText}>📤 Send</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* Dedicated Fullscreen Map Modal (Zero ScrollView Interference) */}
      <Modal
        visible={isFullscreen}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={() => setIsFullscreen(false)}
      >
        <SafeAreaView style={styles.fullscreenModalRoot}>
          <View style={styles.fullscreenHeader}>
            <TouchableOpacity
              onPress={() => setIsFullscreen(false)}
              style={styles.fullscreenBackBtn}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel="Back to safety screen"
            >
              <Text style={styles.fullscreenBackText}>← Back</Text>
            </TouchableOpacity>
            <Text style={styles.fullscreenTitle}>
              {isSosActive ? "🚨 Live SOS Map" : "🗺️ Live Safety Map"}
            </Text>
            {onSendLocation ? (
              <TouchableOpacity
                onPress={() => {
                  setIsFullscreen(false);
                  onSendLocation();
                }}
                style={styles.fullscreenSendBtn}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel="Share live location"
              >
                <Text style={styles.fullscreenSendText}>📤 Share</Text>
              </TouchableOpacity>
            ) : (
              <View style={{ width: 72 }} />
            )}
          </View>

          {renderMapCanvas(true)}
        </SafeAreaView>
      </Modal>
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
  },
  mapCanvas: {
    width: "100%",
    position: "relative",
  },
  fullscreenMapCanvas: {
    flex: 1,
    width: "100%",
    position: "relative",
  },
  map: {
    flex: 1,
  },
  startPin: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: "#0284c7",
    borderWidth: 2.5,
    borderColor: "#ffffff",
    alignItems: "center",
    justifyContent: "center",
  },
  startPinText: {
    color: "#ffffff",
    fontSize: 11,
    fontWeight: "900",
  },
  destPin: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: "#be185d",
    borderWidth: 2.5,
    borderColor: "#ffffff",
    alignItems: "center",
    justifyContent: "center",
  },
  destPinText: {
    color: "#ffffff",
    fontSize: 12,
    fontWeight: "900",
  },
  zonePin: {
    width: 24,
    height: 24,
    borderRadius: 12,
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
    fontSize: 12,
  },
  gpsAcquiringPill: {
    position: "absolute",
    top: 48,
    left: 10,
    backgroundColor: "rgba(120, 53, 15, 0.94)",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    zIndex: 10,
  },
  gpsAcquiringText: {
    color: "#fde68a",
    fontSize: 11,
    fontWeight: "800",
  },
  pulsePin: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: "rgba(56, 189, 248, 0.35)",
    borderWidth: 3,
    borderColor: "#38bdf8",
    alignItems: "center",
    justifyContent: "center",
  },
  pulsePinSos: {
    backgroundColor: "rgba(239, 68, 68, 0.45)",
    borderColor: "#ef4444",
  },
  innerDot: {
    width: 11,
    height: 11,
    borderRadius: 5.5,
    backgroundColor: "#FFFFFF",
  },
  badgeOverlay: {
    position: "absolute",
    top: 10,
    left: 10,
    backgroundColor: "rgba(13, 21, 39, 0.94)",
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: "#38bdf8",
    zIndex: 10,
  },
  badgeText: {
    color: "#38bdf8",
    fontSize: 11,
    fontWeight: "900",
    letterSpacing: 0.4,
  },
  badgeTextSos: {
    color: "#ef4444",
  },
  rightControlsRail: {
    position: "absolute",
    right: 10,
    top: 10,
    gap: 8,
    zIndex: 15,
  },
  mapCtrlBtn: {
    width: 46,
    height: 46,
    borderRadius: 14,
    backgroundColor: "rgba(13, 21, 39, 0.94)",
    borderWidth: 1.5,
    borderColor: "#38bdf8",
    alignItems: "center",
    justifyContent: "center",
    elevation: 4,
  },
  mapCtrlCenterBtn: {
    borderColor: "#10b981",
  },
  mapCtrlExpandBtn: {
    borderColor: "#f59e0b",
  },
  mapCtrlBtnText: {
    color: "#ffffff",
    fontSize: 26,
    fontWeight: "800",
    lineHeight: 28,
  },
  mapCtrlEmoji: {
    color: "#ffffff",
    fontSize: 18,
    fontWeight: "800",
  },
  errorToast: {
    position: "absolute",
    top: 50,
    left: 10,
    right: 68,
    backgroundColor: "rgba(120, 53, 15, 0.94)",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    zIndex: 10,
  },
  errorToastText: {
    color: "#fef3c7",
    fontSize: 11,
    fontWeight: "700",
  },
  attributionBadge: {
    position: "absolute",
    bottom: 6,
    left: 8,
    backgroundColor: "rgba(8, 13, 26, 0.85)",
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 4,
    zIndex: 10,
  },
  attributionText: {
    color: "#cbd5e1",
    fontSize: 9,
    fontWeight: "600",
  },
  footerBar: {
    backgroundColor: "#0b1326",
    borderTopWidth: 1,
    borderTopColor: "#1e293b",
    paddingHorizontal: 10,
    paddingVertical: 10,
    gap: 8,
  },
  traceSummaryPill: {
    flexDirection: "row",
    alignItems: "center",
  },
  traceSummaryText: {
    color: "#e2e8f0",
    fontSize: 12,
    fontWeight: "800",
  },
  footerButtons: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  footerActionBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: 11,
    backgroundColor: "#13223d",
    borderWidth: 1.5,
    borderColor: "#38bdf8",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 8,
  },
  footerActionText: {
    color: "#e0f2fe",
    fontSize: 12,
    fontWeight: "800",
  },
  footerFullMapBtn: {
    borderColor: "#f59e0b",
    backgroundColor: "#1f1a0d",
  },
  footerFullMapText: {
    color: "#fef3c7",
    fontSize: 12,
    fontWeight: "800",
  },
  footerSendBtn: {
    borderColor: "#22c55e",
    backgroundColor: "#14532d",
  },
  footerSendText: {
    color: "#ffffff",
    fontSize: 12,
    fontWeight: "900",
  },
  fullscreenModalRoot: {
    flex: 1,
    backgroundColor: "#080d1a",
  },
  fullscreenHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 12,
    backgroundColor: "#0b1326",
    borderBottomWidth: 1,
    borderBottomColor: "#1e293b",
  },
  fullscreenBackBtn: {
    minHeight: 42,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: "#1e293b",
    borderWidth: 1,
    borderColor: "#475569",
    alignItems: "center",
    justifyContent: "center",
  },
  fullscreenBackText: {
    color: "#ffffff",
    fontSize: 14,
    fontWeight: "900",
  },
  fullscreenTitle: {
    color: "#ffffff",
    fontSize: 16,
    fontWeight: "900",
  },
  fullscreenSendBtn: {
    minHeight: 42,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: "#15803d",
    alignItems: "center",
    justifyContent: "center",
  },
  fullscreenSendText: {
    color: "#ffffff",
    fontSize: 13,
    fontWeight: "900",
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
