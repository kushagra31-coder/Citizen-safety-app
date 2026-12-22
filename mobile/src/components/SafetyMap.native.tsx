import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Modal,
  Platform,
  SafeAreaView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import {
  Camera,
  GeoJSONSource,
  Layer,
  Map,
  Marker,
  type CameraRef,
  type MapRef,
} from "@maplibre/maplibre-react-native";
import { getEffectiveMapConfig, offlineMapManager } from "../services/offline-map-manager";
import {
  TrailPoint,
  calculateTrailDistanceKm,
  filterOutlierPoints,
  isValidCoordinate,
} from "../services/location-trail";
import type { SafetyHazardReport } from "../services/safety-radar";
import { Colors, FontFamily, Radii, Spacing, TouchTarget } from "../theme/tokens";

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
  routeColor = Colors.primary,
  destination = null,
  safetyZones = [],
  isSosActive = false,
  isOfflineSimulated = false,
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

  const hasCoords = isValidCoordinate(latitude, longitude);
  const userLngLat: [number, number] | null = useMemo(
    () => (hasCoords ? [longitude as number, latitude as number] : null),
    [hasCoords, latitude, longitude]
  );

  const filteredTrail = useMemo(() => filterOutlierPoints(locationTrail), [locationTrail]);
  const trailDistanceKm = useMemo(() => calculateTrailDistanceKm(filteredTrail), [filteredTrail]);
  const hasDemoZones = useMemo(() => safetyZones.some((z) => Boolean(z.isDemo)), [safetyZones]);

  const activeCameraRef = isFullscreen ? fullCameraRef : inlineCameraRef;
  const activeMapRef = isFullscreen ? fullMapRef : inlineMapRef;

  useEffect(() => {
    if (Platform.OS === "web" || !userLngLat) return;

    const destKey =
      destination && isValidCoordinate(destination.latitude, destination.longitude)
        ? `${destination.latitude.toFixed(4)},${destination.longitude.toFixed(4)}`
        : null;

    if (destKey && destKey !== lastDestinationKeyRef.current && destination) {
      lastDestinationKeyRef.current = destKey;
      const minLng = Math.min(userLngLat[0], destination.longitude);
      const maxLng = Math.max(userLngLat[0], destination.longitude);
      const minLat = Math.min(userLngLat[1], destination.latitude);
      const maxLat = Math.max(userLngLat[1], destination.latitude);
      if (maxLng - minLng > 0.001 || maxLat - minLat > 0.001) {
        activeCameraRef.current?.fitBounds([minLng, minLat, maxLng, maxLat], {
          padding: { top: 64, right: 72, bottom: 64, left: 48 },
          duration: 500,
        });
      } else {
        activeCameraRef.current?.easeTo({
          center: [destination.longitude, destination.latitude],
          zoom: 14,
          duration: 500,
        });
      }
      return;
    }

    if (!destKey) {
      lastDestinationKeyRef.current = null;
    }

    if (!hasCenteredOnGpsRef.current) {
      hasCenteredOnGpsRef.current = true;
      centerRef.current = userLngLat;
      zoomRef.current = DEFAULT_MAP_ZOOM;
      activeCameraRef.current?.easeTo({
        center: userLngLat,
        zoom: DEFAULT_MAP_ZOOM,
        duration: 450,
      });
    }
  }, [destination, userLngLat, activeCameraRef]);

  const handleStepZoom = async (delta: number) => {
    if (Platform.OS === "web") return;
    let currentZoom = zoomRef.current;
    try {
      const queriedZoom = await activeMapRef.current?.getZoom();
      if (typeof queriedZoom === "number" && Number.isFinite(queriedZoom)) {
        currentZoom = queriedZoom;
      }
    } catch {
      // Use last tracked zoomRef when query fails
    }
    const nextZoom = clampMapZoom(currentZoom + delta);
    zoomRef.current = nextZoom;
    activeCameraRef.current?.zoomTo(nextZoom, { duration: 220 });
  };

  const handleRecenter = () => {
    if (Platform.OS === "web") return;
    const target = userLngLat ?? centerRef.current;
    if (!target) return;
    const nextZoom = zoomRef.current < 11 ? DEFAULT_MAP_ZOOM : zoomRef.current;
    zoomRef.current = nextZoom;
    centerRef.current = target;
    activeCameraRef.current?.easeTo({
      center: target,
      zoom: nextZoom,
      duration: 400,
    });
  };

  useEffect(() => {
    let isMounted = true;
    if (hasCoords) {
      offlineMapManager
        .isLocationCoveredOffline(longitude as number, latitude as number)
        .then((res) => {
          if (isMounted) setOfflineStatus(res);
        })
        .catch(() => {});
    }
    return () => {
      isMounted = false;
    };
  }, [latitude, longitude, hasCoords]);

  const trailCoords: [number, number][] = useMemo(() => {
    const pts: [number, number][] = filteredTrail.map((p) => [p.longitude, p.latitude]);
    if (userLngLat && pts.length > 0) {
      const last = pts[pts.length - 1];
      if (last[0] !== userLngLat[0] || last[1] !== userLngLat[1]) {
        const merged = filterOutlierPoints([
          filteredTrail[filteredTrail.length - 1],
          { latitude: userLngLat[1], longitude: userLngLat[0], timestamp: new Date().toISOString() },
        ]);
        if (merged.length === 2) {
          pts.push(userLngLat);
        }
      }
    }
    return pts;
  }, [filteredTrail, userLngLat]);

  const trailGeoJSON = useMemo(() => {
    return {
      type: "FeatureCollection" as const,
      features: [
        {
          type: "Feature" as const,
          geometry: {
            type: "LineString" as const,
            coordinates: trailCoords,
          },
          properties: {
            color: isSosActive ? Colors.emergency : Colors.primary,
          },
        },
      ],
    };
  }, [trailCoords, isSosActive]);

  const routeGeoJSON = useMemo(() => {
    const coords = routeCoordinates
      .filter((p) => isValidCoordinate(p.latitude, p.longitude))
      .map((p) => [p.longitude, p.latitude] as [number, number]);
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
  }, [routeCoordinates, routeColor]);

  const startCoord = trailCoords.length >= 2 ? trailCoords[0] : null;
  const isActuallyOffline = (isOfflineSimulated || mapLoadError) && offlineStatus.isCovered;
  const sourceBadgeLabel = isSosActive
    ? "SOS live trace"
    : isActuallyOffline
    ? `Offline cache: ${offlineStatus.regionName || "saved"}`
    : mapLoadError
    ? "Tiles unavailable"
    : mapConfig.providerName.includes("MapTiler")
    ? "Online: MapTiler"
    : "Online: OpenFreeMap";

  const renderMapCanvas = (fullscreenMode: boolean) => {
    const mapRefToUse = fullscreenMode ? fullMapRef : inlineMapRef;
    const camRefToUse = fullscreenMode ? fullCameraRef : inlineCameraRef;

    if (!userLngLat) {
      return (
        <View
          style={fullscreenMode ? styles.fullscreenMapCanvas : [styles.acquiringBox, { height }]}
        >
          <Ionicons name="locate-outline" size={32} color={Colors.primary} />
          <Text style={styles.acquiringTitle}>Acquiring your location</Text>
          <Text style={styles.acquiringSub}>
            Waiting for a real GPS fix. No placeholder city coordinates are shown.
          </Text>
        </View>
      );
    }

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
          scaleBarPosition={{ top: 54, left: 10 }}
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

          {/* Planned route (dashed line — visually distinct from solid travelled trace) */}
          {routeCoordinates.length >= 2 && (
            <GeoJSONSource id="planned-route-source" data={routeGeoJSON}>
              <Layer
                id="planned-route-layer"
                type="line"
                style={{
                  lineColor: ["get", "color"],
                  lineWidth: 4,
                  lineOpacity: 0.9,
                  lineDasharray: [2, 2],
                  lineCap: "round",
                  lineJoin: "round",
                }}
              />
            </GeoJSONSource>
          )}

          {/* Travelled trace (solid line, filtered for accuracy & implausible jumps) */}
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

          {startCoord && (
            <Marker id="trail-start-pin" lngLat={startCoord}>
              <View style={styles.startPin}>
                <Text style={styles.pinLetter}>S</Text>
              </View>
            </Marker>
          )}

          {safetyZones.slice(0, 15).map((zone) => (
            <Marker
              key={`zone-${zone.id}`}
              id={`zone-${zone.id}`}
              lngLat={[zone.longitude, zone.latitude]}
            >
              <View style={styles.zonePinWrap}>
                {zone.isDemo ? <Text style={styles.demoTag}>Demo</Text> : null}
                <View
                  style={[
                    styles.zonePin,
                    zone.severity === "SAFE" ? styles.zonePinSafe : styles.zonePinRisk,
                  ]}
                >
                  <Ionicons
                    name={zone.severity === "SAFE" ? "shield-outline" : "warning-outline"}
                    size={13}
                    color={Colors.white}
                  />
                </View>
              </View>
            </Marker>
          ))}

          {destination && isValidCoordinate(destination.latitude, destination.longitude) && (
            <Marker id="route-dest-pin" lngLat={[destination.longitude, destination.latitude]}>
              <View style={styles.destPin}>
                <Text style={styles.pinLetter}>D</Text>
              </View>
            </Marker>
          )}

          <Marker id="user-location-pulse" lngLat={userLngLat}>
            <View style={[styles.pulsePin, isSosActive && styles.pulsePinSos]}>
              <View style={styles.innerDot} />
            </View>
          </Marker>
        </Map>

        {/* Honest map source badge */}
        <View style={styles.badgeOverlay}>
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={onOpenMapManager}
            style={styles.badgeTouchable}
            accessibilityRole="button"
            accessibilityLabel={`${sourceBadgeLabel}. Tap to manage offline map cache`}
          >
            <Ionicons
              name={
                isSosActive
                  ? "warning"
                  : isActuallyOffline
                  ? "cloud-offline-outline"
                  : mapLoadError
                  ? "alert-circle-outline"
                  : "globe-outline"
              }
              size={14}
              color={isSosActive ? Colors.emergency : mapLoadError ? Colors.warning : Colors.primary}
            />
            <Text style={[styles.badgeText, isSosActive && styles.badgeTextSos]}>
              {sourceBadgeLabel}
            </Text>
          </TouchableOpacity>
        </View>

        {hasDemoZones ? (
          <View style={styles.demoDataBanner}>
            <Text style={styles.demoDataText}>Demo data pins enabled</Text>
          </View>
        ) : null}

        {/* Large 48dp+ right-side accessible controls */}
        <View style={styles.rightControlsRail}>
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => void handleStepZoom(ZOOM_STEP)}
            style={styles.mapCtrlBtn}
            accessibilityRole="button"
            accessibilityLabel="Zoom in map"
          >
            <Ionicons name="add" size={24} color={Colors.textPrimary} />
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => void handleStepZoom(-ZOOM_STEP)}
            style={styles.mapCtrlBtn}
            accessibilityRole="button"
            accessibilityLabel="Zoom out map"
          >
            <Ionicons name="remove" size={24} color={Colors.textPrimary} />
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.8}
            onPress={handleRecenter}
            style={[styles.mapCtrlBtn, styles.mapCtrlPrimary]}
            accessibilityRole="button"
            accessibilityLabel="Center map on my location"
          >
            <Ionicons name="locate-outline" size={22} color={Colors.primary} />
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => setIsFullscreen(!fullscreenMode)}
            style={styles.mapCtrlBtn}
            accessibilityRole="button"
            accessibilityLabel={fullscreenMode ? "Exit full screen map" : "Open full screen map"}
          >
            <Ionicons
              name={fullscreenMode ? "contract-outline" : "expand-outline"}
              size={22}
              color={Colors.textPrimary}
            />
          </TouchableOpacity>
        </View>

        <View style={styles.attributionBadge}>
          <Text style={styles.attributionText}>{mapConfig.attribution}</Text>
        </View>
      </View>
    );
  };

  if (Platform.OS === "web" || !Map) {
    return (
      <View style={[styles.container, { minHeight: height }]}>
        <View style={[styles.acquiringBox, { height }]}>
          <Ionicons name="map-outline" size={32} color={Colors.primary} />
          <Text style={styles.acquiringTitle}>Live safety map</Text>
          <Text style={styles.acquiringSub}>
            Native MapLibre renders on Android and iOS ({sourceBadgeLabel}).
            {hasCoords ? ` GPS ready (±${Math.round(accuracy)}m).` : " Waiting for GPS fix."}
          </Text>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {renderMapCanvas(false)}

      {/* Non-overlapping accessible footer bar */}
      <View style={styles.footerBar}>
        <View style={styles.legendRow}>
          <View style={styles.legendItem}>
            <View style={[styles.legendSwatchSolid, isSosActive && { backgroundColor: Colors.emergency }]} />
            <Text style={styles.legendText}>
              Trace: {trailDistanceKm.toFixed(2)} km ({filteredTrail.length} pts)
            </Text>
          </View>
          {routeCoordinates.length >= 2 ? (
            <View style={styles.legendItem}>
              <View style={[styles.legendSwatchDashed, { borderColor: routeColor }]} />
              <Text style={styles.legendText}>Planned route</Text>
            </View>
          ) : null}
        </View>

        <View style={styles.footerButtons}>
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={handleRecenter}
            disabled={!hasCoords}
            style={[styles.footerBtn, !hasCoords && styles.disabledBtn]}
            accessibilityRole="button"
            accessibilityLabel="Center on my location"
          >
            <Ionicons name="locate-outline" size={16} color={Colors.primary} />
            <Text style={styles.footerBtnText}>My spot</Text>
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => setIsFullscreen(true)}
            style={styles.footerBtn}
            accessibilityRole="button"
            accessibilityLabel="Open full screen map"
          >
            <Ionicons name="expand-outline" size={16} color={Colors.textPrimary} />
            <Text style={styles.footerBtnText}>Full map</Text>
          </TouchableOpacity>

          {onSendLocation ? (
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={onSendLocation}
              style={[styles.footerBtn, styles.footerSendBtn]}
              accessibilityRole="button"
              accessibilityLabel="Share my location"
            >
              <Ionicons name="share-outline" size={16} color={Colors.textOnPrimary} />
              <Text style={styles.footerSendText}>Share</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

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
              accessibilityLabel="Back to previous screen"
            >
              <Ionicons name="arrow-back" size={20} color={Colors.textPrimary} />
              <Text style={styles.fullscreenBackText}>Back</Text>
            </TouchableOpacity>
            <Text style={styles.fullscreenTitle}>
              {isSosActive ? "Live SOS map" : "Live map"}
            </Text>
            {onSendLocation ? (
              <TouchableOpacity
                onPress={() => {
                  setIsFullscreen(false);
                  onSendLocation();
                }}
                style={styles.fullscreenShareBtn}
                accessibilityRole="button"
                accessibilityLabel="Share location"
              >
                <Ionicons name="share-outline" size={18} color={Colors.textOnPrimary} />
                <Text style={styles.fullscreenShareText}>Share</Text>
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
    borderRadius: Radii.panel,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: Colors.surfaceMuted,
  },
  mapCanvas: { width: "100%", position: "relative" },
  fullscreenMapCanvas: { flex: 1, width: "100%", position: "relative" },
  map: { flex: 1 },
  acquiringBox: {
    width: "100%",
    backgroundColor: Colors.backgroundDeep,
    alignItems: "center",
    justifyContent: "center",
    padding: Spacing.xl,
    gap: Spacing.sm,
  },
  acquiringTitle: {
    color: Colors.textPrimary,
    fontSize: 15,
    fontWeight: "700",
    fontFamily: FontFamily.heading,
  },
  acquiringSub: {
    color: Colors.textSecondary,
    fontSize: 12,
    textAlign: "center",
    lineHeight: 17,
  },
  startPin: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: Colors.surface,
    borderWidth: 2,
    borderColor: Colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  destPin: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: Colors.warning,
    borderWidth: 2,
    borderColor: Colors.background,
    alignItems: "center",
    justifyContent: "center",
  },
  pinLetter: { color: Colors.textPrimary, fontSize: 11, fontWeight: "800" },
  zonePinWrap: { alignItems: "center" },
  demoTag: {
    backgroundColor: Colors.warning,
    color: Colors.background,
    fontSize: 9,
    fontWeight: "800",
    paddingHorizontal: 4,
    borderRadius: 4,
    marginBottom: 2,
  },
  zonePin: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: Colors.white,
    alignItems: "center",
    justifyContent: "center",
  },
  zonePinSafe: { backgroundColor: Colors.primary },
  zonePinRisk: { backgroundColor: Colors.emergency },
  pulsePin: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: Colors.primarySoft,
    borderWidth: 3,
    borderColor: Colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  pulsePinSos: {
    backgroundColor: Colors.emergencySoft,
    borderColor: Colors.emergency,
  },
  innerDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: Colors.white },
  badgeOverlay: {
    position: "absolute",
    top: Spacing.sm,
    left: Spacing.sm,
    backgroundColor: Colors.scrim,
    borderRadius: Radii.control,
    borderWidth: 1,
    borderColor: Colors.border,
    zIndex: 10,
  },
  badgeTouchable: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.xs,
    paddingHorizontal: Spacing.md,
    minHeight: 36,
  },
  badgeText: { color: Colors.textPrimary, fontSize: 11, fontWeight: "700" },
  badgeTextSos: { color: Colors.emergency },
  demoDataBanner: {
    position: "absolute",
    top: 48,
    left: Spacing.sm,
    backgroundColor: Colors.warning,
    borderRadius: Radii.control,
    paddingHorizontal: Spacing.sm,
    paddingVertical: 3,
    zIndex: 10,
  },
  demoDataText: { color: Colors.background, fontSize: 10, fontWeight: "800" },
  rightControlsRail: {
    position: "absolute",
    right: Spacing.sm,
    top: Spacing.sm,
    gap: Spacing.sm,
    zIndex: 15,
  },
  mapCtrlBtn: {
    width: TouchTarget.min,
    height: TouchTarget.min,
    borderRadius: Radii.control,
    backgroundColor: Colors.scrim,
    borderWidth: 1,
    borderColor: Colors.border,
    alignItems: "center",
    justifyContent: "center",
    elevation: 4,
  },
  mapCtrlPrimary: { borderColor: Colors.primary },
  attributionBadge: {
    position: "absolute",
    bottom: 6,
    left: Spacing.sm,
    backgroundColor: Colors.scrim,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    zIndex: 10,
  },
  attributionText: { color: Colors.textSecondary, fontSize: 9, fontWeight: "600" },
  footerBar: {
    backgroundColor: Colors.backgroundDeep,
    borderTopWidth: 1,
    borderTopColor: Colors.border,
    padding: Spacing.md,
    gap: Spacing.sm,
  },
  legendRow: { flexDirection: "row", flexWrap: "wrap", gap: Spacing.md, alignItems: "center" },
  legendItem: { flexDirection: "row", alignItems: "center", gap: Spacing.xs },
  legendSwatchSolid: { width: 16, height: 3, backgroundColor: Colors.primary, borderRadius: 2 },
  legendSwatchDashed: { width: 16, height: 0, borderTopWidth: 2.5, borderStyle: "dashed" },
  legendText: { color: Colors.textSecondary, fontSize: 12, fontWeight: "600" },
  footerButtons: { flexDirection: "row", gap: Spacing.sm },
  footerBtn: {
    flex: 1,
    minHeight: TouchTarget.min,
    borderRadius: Radii.control,
    backgroundColor: Colors.surfaceMuted,
    borderWidth: 1,
    borderColor: Colors.border,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: Spacing.xs,
    paddingHorizontal: Spacing.sm,
  },
  footerBtnText: { color: Colors.textPrimary, fontSize: 12, fontWeight: "700" },
  footerSendBtn: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  footerSendText: { color: Colors.textOnPrimary, fontSize: 12, fontWeight: "800" },
  disabledBtn: { opacity: 0.45 },
  fullscreenModalRoot: { flex: 1, backgroundColor: Colors.background },
  fullscreenHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    backgroundColor: Colors.surfaceMuted,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  fullscreenBackBtn: {
    minHeight: TouchTarget.min,
    paddingHorizontal: Spacing.md,
    borderRadius: Radii.control,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.xs,
  },
  fullscreenBackText: { color: Colors.textPrimary, fontSize: 13, fontWeight: "700" },
  fullscreenTitle: {
    color: Colors.textPrimary,
    fontSize: 16,
    fontWeight: "700",
    fontFamily: FontFamily.heading,
  },
  fullscreenShareBtn: {
    minHeight: TouchTarget.min,
    paddingHorizontal: Spacing.md,
    borderRadius: Radii.control,
    backgroundColor: Colors.primary,
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.xs,
  },
  fullscreenShareText: { color: Colors.textOnPrimary, fontSize: 13, fontWeight: "800" },
});
