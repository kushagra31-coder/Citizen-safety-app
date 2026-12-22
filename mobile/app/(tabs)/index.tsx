import React, { useEffect, useState, useRef } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  Switch,
  Linking,
  StyleSheet,
  Alert,
  Modal,
  Pressable,
  Animated
} from "react-native";
import { useRouter } from "expo-router";
import * as Location from "expo-location";
import { Audio } from "expo-av";
import {
  createIncidentAPI,
  fetchIncidentAPI,
  fetchLiveLocationStatusAPI,
  resolveIncidentAPI,
  sendLocationAPI,
  setLiveSharingAPI,
  IncidentResponse,
} from "../../src/services/api";
import {
  buildLiveLocationPayload,
  liveLocationController,
  shouldCollectLocation,
} from "../../src/services/live-location";
import { offlineOutbox } from "../../src/services/offline-outbox";
import { shakeDetector } from "../../src/services/shake-detector";
import { useAuth } from "../../src/context/AuthContext";
import { SafetyMap } from "../../src/components/SafetyMap";
import { EvidenceRecorderModal } from "../../src/components/EvidenceRecorderModal";
import { LiveShareModal } from "../../src/components/LiveShareModal";
import { ReportHazardModal } from "../../src/components/ReportHazardModal";
import { SafetyHazardReport, safetyRadarService } from "../../src/services/safety-radar";
import { generateSecureUUID } from "../../src/utils/uuid";
import {
  emergencyContactsService,
  EmergencyContact,
  SosHandoffMode,
  buildSOSBroadcastMessage,
  callPhoneNumber,
  getAlertableRelationContacts,
  sendSMSToPhones,
  setSosHandoffMode,
  subscribeSosHandoffMode,
  triggerAutomaticRelationAlerts,
} from "../../src/services/emergency-contacts";
import {
  DirectSosPermissionStatus,
  getDirectSosPermissionStatus,
  isDirectSosNativeAvailable,
  requestDirectSosPermissions,
} from "../../src/services/direct-sos";
import { locationTrailService, TrailPoint } from "../../src/services/location-trail";

export default function HomeScreen() {
  const router = useRouter();
  const { user, session, signOut } = useAuth();
  const userDisplayName = user?.user_metadata?.display_name || user?.email?.split("@")[0] || "User";
  const [location, setLocation] = useState<{ latitude: number; longitude: number; accuracy?: number | null } | null>(null);
  const [activeIncident, setActiveIncident] = useState<IncidentResponse | null>(null);
  const activeIncidentRef = useRef<IncidentResponse | null>(null);
  const [shareLocationEnabled, setShareLocationEnabled] = useState(false);
  const [hasPendingLiveFix, setHasPendingLiveFix] = useState(false);
  const [lastLiveSyncedAt, setLastLiveSyncedAt] = useState<string | null>(null);
  const shareLocationEnabledRef = useRef(false);
  const noInternetRef = useRef(false);
  const sessionRef = useRef(session);
  const userRef = useRef(user);

  // Modals & Live Travel Data
  const [showEvidenceModal, setShowEvidenceModal] = useState(false);
  const [showLiveShareModal, setShowLiveShareModal] = useState(false);
  const [showHazardModal, setShowHazardModal] = useState(false);
  const [mapInteracting, setMapInteracting] = useState(false);
  const [sosHandoffMode, setSosHandoffModeState] = useState<SosHandoffMode>(() =>
    isDirectSosNativeAvailable() ? "auto_silent" : "none"
  );
  const [lastHandoffTarget, setLastHandoffTarget] = useState<"auto_silent" | "silent_sms">(
    "auto_silent"
  );
  const [directPerms, setDirectPerms] = useState<DirectSosPermissionStatus>({
    nativeAvailable: isDirectSosNativeAvailable(),
    sendSms: false,
    callPhone: false,
  });
  const sosHandoffModeRef = useRef<SosHandoffMode>(
    isDirectSosNativeAvailable() ? "auto_silent" : "none"
  );
  const [emergencyContacts, setEmergencyContacts] = useState<EmergencyContact[]>([]);
  const [safetyZones, setSafetyZones] = useState<SafetyHazardReport[]>([]);
  const [locationTrail, setLocationTrail] = useState<TrailPoint[]>([]);

  // Developer Failure State Simulators
  const [noInternet, setNoInternet] = useState(false);
  const [gpsActive, setGpsActive] = useState(true);
  const [pendingOutboxCount, setPendingOutboxCount] = useState(0);

  // Siren state
  const [sirenPlaying, setSirenPlaying] = useState(false);
  const soundRef = useRef<Audio.Sound | null>(null);

  // Hold SOS animation & countdown state
  const [holding, setHolding] = useState(false);
  const [showCountdown, setShowCountdown] = useState(false);
  const [countdownSeconds, setCountdownSeconds] = useState(3);
  const countdownTimerRef = useRef<any>(null);
  const holdTimerRef = useRef<any>(null);
  const progressAnim = useRef(new Animated.Value(0)).current;
  const isSosFiringRef = useRef(false);
  const startCountdownRef = useRef<(triggerType?: "manual" | "shake" | "voice") => void>(() => {});
  const fireSOSAlertRef = useRef<(triggerType?: "manual" | "shake" | "voice") => Promise<void>>(async () => {});

  useEffect(() => {
    shareLocationEnabledRef.current = shareLocationEnabled;
  }, [shareLocationEnabled]);

  useEffect(() => {
    noInternetRef.current = noInternet;
  }, [noInternet]);

  useEffect(() => {
    sessionRef.current = session;
    userRef.current = user;
  }, [session, user]);

  useEffect(() => {
    activeIncidentRef.current = activeIncident;
  }, [activeIncident]);

  useEffect(() => {
    const unsubShake = shakeDetector.subscribeShake(() => {
      if (!activeIncidentRef.current) {
        router.navigate("/(tabs)" as any);
        startCountdownRef.current("shake");
      }
    });
    const unsubHandoff = subscribeSosHandoffMode((mode) => {
      sosHandoffModeRef.current = mode;
      setSosHandoffModeState(mode);
      if (mode === "auto_silent" || mode === "silent_sms") {
        setLastHandoffTarget(mode);
      }
    });

    if (isDirectSosNativeAvailable()) {
      void getDirectSosPermissionStatus().then((status) => {
        setDirectPerms(status);
        if (!status.sendSms || !status.callPhone) {
          void requestDirectSosPermissions().then(setDirectPerms);
        }
      });
    }

    // Initialize & load persistent offline outbox
    const initOutbox = async () => {
      const pending = await offlineOutbox.getPending();
      setPendingOutboxCount(pending.length);
      const pendingFix = await liveLocationController.loadPendingFix();
      setHasPendingLiveFix(Boolean(pendingFix));
    };
    initOutbox();

    // Restore server-side normal live sharing toggle for authenticated non-demo sessions
    const restoreLiveSharing = async () => {
      const token = session?.access_token;
      if (!token || token === "mock-demo-access-token") return;
      const status = await fetchLiveLocationStatusAPI();
      if (status?.is_sharing && status.mode === "normal") {
        setShareLocationEnabled(true);
      }
    };
    restoreLiveSharing();

    const unsubContacts = emergencyContactsService.subscribe(setEmergencyContacts);
    const unsubTrail = locationTrailService.subscribe(setLocationTrail);
    void safetyRadarService.syncCommunityHazardsFromBackend().then(setSafetyZones);

    return () => {
      unsubShake();
      unsubHandoff();
      unsubContacts();
      unsubTrail();
      if (soundRef.current) {
        soundRef.current.unloadAsync();
      }
      if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
      if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
    };
  }, []);

  // Watch live GPS movement and trace travelled path whenever gpsActive is enabled
  useEffect(() => {
    let subscription: Location.LocationSubscription | null = null;
    let isMounted = true;

    const startWatching = async () => {
      if (!gpsActive) return;
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status !== "granted" || !isMounted) return;

        const initial = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.High,
        });
        if (initial?.coords && isMounted) {
          setLocation(initial.coords);
          locationTrailService.addPoint({
            latitude: initial.coords.latitude,
            longitude: initial.coords.longitude,
            accuracy: initial.coords.accuracy,
          });
          void syncLiveLocationFix(initial.coords);
          void safetyRadarService
            .syncCommunityHazardsFromBackend(initial.coords.latitude, initial.coords.longitude)
            .then((zones) => {
              if (isMounted) setSafetyZones(zones);
            });
        }

        subscription = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.High,
            distanceInterval: 8,
            timeInterval: 4000,
          },
          (pos) => {
            if (!isMounted || !pos?.coords) return;
            setLocation(pos.coords);
            locationTrailService.addPoint({
              latitude: pos.coords.latitude,
              longitude: pos.coords.longitude,
              accuracy: pos.coords.accuracy,
            });
            void syncLiveLocationFix(pos.coords);
          }
        );
      } catch (e) {
        console.log("Location watcher unavailable");
      }
    };

    startWatching();
    return () => {
      isMounted = false;
      if (subscription) {
        subscription.remove();
      }
    };
  }, [gpsActive]);

  // Sync outbox whenever connectivity is restored (noInternet toggled off)
  useEffect(() => {
    const handleReconnectionSync = async () => {
      if (!noInternet) {
        const { synced } = await offlineOutbox.sync();
        if (synced && synced.length > 0) {
          setActiveIncident(synced[0]);
        }
        const pendingFix = await liveLocationController.loadPendingFix();
        if (pendingFix) {
          const flushed = await liveLocationController.flushPendingFix(() => noInternetRef.current);
          setHasPendingLiveFix(!flushed);
          if (flushed) {
            setLastLiveSyncedAt(new Date().toISOString());
          }
        }
      }
      const pending = await offlineOutbox.getPending();
      setPendingOutboxCount(pending.length);
    };
    handleReconnectionSync();
  }, [noInternet]);

  const syncLiveLocationFix = async (coords: { latitude: number; longitude: number; accuracy?: number | null }) => {
    const token = sessionRef.current?.access_token;
    const currentUser = userRef.current;
    const isSosActiveNow = Boolean(activeIncidentRef.current && activeIncidentRef.current.status !== "resolved");
    if (!token || token === "mock-demo-access-token" || !currentUser?.id) return;
    if (!shouldCollectLocation(isSosActiveNow, shareLocationEnabledRef.current)) return;

    const payload = buildLiveLocationPayload(
      {
        latitude: coords.latitude,
        longitude: coords.longitude,
        accuracy_m: coords.accuracy ?? null,
        recorded_at: new Date().toISOString(),
      },
      isSosActiveNow ? "emergency" : "normal",
      activeIncidentRef.current?.id ?? null
    );

    const { sent } = await liveLocationController.sendOrQueueFix(currentUser.id, payload, {
      offlineSimulated: noInternetRef.current,
      onQueueChanged: (hasPending) => setHasPendingLiveFix(hasPending),
    });
    if (sent) {
      setLastLiveSyncedAt(new Date().toISOString());
    } else if (!noInternetRef.current) {
      liveLocationController.scheduleRetry(
        (synced) => {
          if (synced) {
            setHasPendingLiveFix(false);
            setLastLiveSyncedAt(new Date().toISOString());
          }
        },
        () => noInternetRef.current
      );
    }
  };

  const handleToggleLiveShare = async (next: boolean) => {
    setShareLocationEnabled(next);
    shareLocationEnabledRef.current = next;
    const token = sessionRef.current?.access_token;
    if (!token || token === "mock-demo-access-token") return;
    if (!noInternetRef.current) {
      await setLiveSharingAPI(next);
    }
    if (next && location && gpsActive) {
      await syncLiveLocationFix(location);
    }
  };

  // Poll active incident status from backend & fresh GPS coordinates
  useEffect(() => {
    let interval: any;
    if (activeIncident && activeIncident.status !== "resolved") {
      interval = setInterval(async () => {
        if (!noInternet) {
          const updated = await fetchIncidentAPI(activeIncident.id);
          if (updated) {
            setActiveIncident(updated);
          }
          if (gpsActive) {
            try {
              const fresh = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
              if (fresh?.coords) {
                setLocation(fresh.coords);
                await sendLocationAPI(activeIncident.id, {
                  latitude: fresh.coords.latitude,
                  longitude: fresh.coords.longitude,
                  accuracy_m: fresh.coords.accuracy || 10,
                  captured_at: new Date().toISOString()
                });
                void syncLiveLocationFix(fresh.coords);
              }
            } catch (e) {
              if (location) {
                await sendLocationAPI(activeIncident.id, {
                  latitude: location.latitude,
                  longitude: location.longitude,
                  accuracy_m: location.accuracy || 12,
                  captured_at: new Date().toISOString()
                });
              }
            }
          }
        }
        const pending = await offlineOutbox.getPending();
        setPendingOutboxCount(pending.length);
      }, 3000);
    }
    return () => clearInterval(interval);
  }, [activeIncident, noInternet, gpsActive, location]);

  // Shake subscription is managed cleanly by shakeDetector.subscribeShake in useEffect above.

  const toggleSiren = async () => {
    try {
      if (sirenPlaying) {
        if (soundRef.current) {
          await soundRef.current.stopAsync();
        }
        setSirenPlaying(false);
      } else {
        const { sound } = await Audio.Sound.createAsync(
          require("../../assets/siren.wav")
        );
        soundRef.current = sound;
        await sound.setIsLoopingAsync(true);
        await sound.playAsync();
        setSirenPlaying(true);
      }
    } catch (e) {
      Alert.alert("Siren", "Alert Siren Audio Playing...");
    }
  };

  const startHold = () => {
    setHolding(true);
    Animated.timing(progressAnim, {
      toValue: 1,
      duration: 1500,
      useNativeDriver: false
    }).start();

    holdTimerRef.current = setTimeout(() => {
      setHolding(false);
      progressAnim.setValue(0);
      startCountdown("manual");
    }, 1500);
  };

  const cancelHold = () => {
    if (!holding) return;
    setHolding(false);
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
    Animated.timing(progressAnim, {
      toValue: 0,
      duration: 200,
      useNativeDriver: false
    }).start();
  };

  const startCountdown = (triggerType: "manual" | "shake" | "voice" = "manual") => {
    setCountdownSeconds(3);
    setShowCountdown(true);

    if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);

    countdownTimerRef.current = setInterval(() => {
      setCountdownSeconds((prev) => {
        if (prev <= 1) {
          clearInterval(countdownTimerRef.current);
          setShowCountdown(false);
          void fireSOSAlertRef.current(triggerType);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  };

  const cancelCountdownModal = () => {
    if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
    setShowCountdown(false);
  };

  const fireSOSAlert = async (triggerType: "manual" | "shake" | "voice" = "manual") => {
    // Prevent duplicate SOS submissions from rapid double-tapping
    if (isSosFiringRef.current) {
      console.warn("[SOS] Alert dispatch already in flight; ignoring duplicate trigger.");
      return;
    }
    isSosFiringRef.current = true;

    try {
      const clientEventId = generateSecureUUID();
    
    if (!sirenPlaying) {
      toggleSiren();
    }

    const backendTrigger: "manual" | "shake" | "voice_keyword" | "missed_check_in" | "other" =
      triggerType === "voice" ? "voice_keyword" : triggerType === "shake" ? "shake" : "manual";

    const payload = {
      client_event_id: clientEventId,
      trigger: backendTrigger,
      occurred_at: new Date().toISOString(),
      location: gpsActive && location ? {
        latitude: location.latitude,
        longitude: location.longitude,
        accuracy_m: location.accuracy || 10,
        captured_at: new Date().toISOString()
      } : undefined,
      share_location: true
    };

    if (noInternet) {
      offlineOutbox.enqueue(payload);
      const offlineIncident = {
        id: clientEventId,
        owner_id: "user-123",
        client_event_id: clientEventId,
        trigger: backendTrigger,
        status: "draft_local" as const,
        alert_status: "queued" as const,
        started_at: new Date().toISOString()
      };
      setActiveIncident(offlineIncident);
      activeIncidentRef.current = offlineIncident;
      const activeHandoff = sosHandoffModeRef.current;
      if (activeHandoff !== "none") {
        void triggerAutomaticRelationAlerts({
          latitude: gpsActive ? location?.latitude : undefined,
          longitude: gpsActive ? location?.longitude : undefined,
          incidentId: clientEventId,
          senderName: userDisplayName,
          locationTrail,
          handoffMode: activeHandoff,
        });
      }
      return;
    }

    const res = await createIncidentAPI(payload);
    if (res) {
      setActiveIncident(res);
      activeIncidentRef.current = res;
    } else {
      offlineOutbox.enqueue(payload);
      const localIncident = {
        id: clientEventId,
        owner_id: "user-123",
        client_event_id: clientEventId,
        trigger: backendTrigger,
        status: "draft_local" as const,
        alert_status: "queued" as const,
        started_at: new Date().toISOString()
      };
      setActiveIncident(localIncident);
      activeIncidentRef.current = localIncident;
    }

    const activeHandoff = sosHandoffModeRef.current;
    if (activeHandoff !== "none") {
      void triggerAutomaticRelationAlerts({
        latitude: gpsActive ? location?.latitude : undefined,
        longitude: gpsActive ? location?.longitude : undefined,
        incidentId: res?.id || clientEventId,
        senderName: userDisplayName,
        locationTrail,
        handoffMode: activeHandoff,
      });
    }
  } catch (err) {
    console.error("[SOS] Error firing SOS alert:", err);
    Alert.alert("SOS Emergency", "Emergency alert recorded locally. Outbox will sync when online.");
  } finally {
    setTimeout(() => {
      isSosFiringRef.current = false;
    }, 1200);
  }
};

  startCountdownRef.current = startCountdown;
  fireSOSAlertRef.current = fireSOSAlert;

  const handleResolveIncident = async () => {
    if (activeIncident && activeIncident.id) {
      await resolveIncidentAPI(activeIncident.id);
      setActiveIncident(null);
      activeIncidentRef.current = null;
      if (sirenPlaying && soundRef.current) {
        soundRef.current.stopAsync();
        setSirenPlaying(false);
      }
    }
  };

  const fillWidth = progressAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ["0%", "100%"]
  });

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.contentContainer}
      scrollEnabled={!mapInteracting}
    >
      {/* Brand Header */}
      <View style={styles.headerRow}>
        <View style={styles.brandContainer}>
          <Text style={styles.shieldIcon}>🛡️</Text>
          <Text style={styles.brandTitle}>Citizen Safety</Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <TouchableOpacity onPress={() => router.push("/guardians" as any)} style={styles.guardiansLink}>
            <Text style={styles.guardiansLinkText}>👥 Guardians</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => {
              Alert.alert("Sign Out", "Are you sure you want to sign out?", [
                { text: "Cancel", style: "cancel" },
                { text: "Sign Out", style: "destructive", onPress: () => signOut() },
              ]);
            }}
            style={styles.signOutHeaderBtn}
          >
            <Text style={styles.signOutHeaderBtnText}>Sign Out 🚪</Text>
          </TouchableOpacity>
        </View>
      </View>

      <Text style={styles.greetingTitle}>Hello, {userDisplayName} 👋</Text>

      {/* Developer Failure State Simulators Card */}
      <View style={styles.simulatorCard}>
        <Text style={styles.simulatorHeader}>FAILURE STATE SIMULATORS (FOR DEVELOPERS)</Text>
        <View style={styles.simulatorRow}>
          <View style={styles.toggleGroup}>
            <Text style={styles.redDot}>🔴</Text>
            <Text style={styles.toggleLabel}>No Internet (Offline)</Text>
            <Switch
              value={noInternet}
              onValueChange={setNoInternet}
              trackColor={{ false: "#374151", true: "#ef4444" }}
              thumbColor={noInternet ? "#fef2f2" : "#9ca3af"}
            />
          </View>

          <View style={styles.toggleGroup}>
            <Text style={styles.greenDot}>🟢</Text>
            <Text style={styles.toggleLabel}>GPS Active</Text>
            <Switch
              value={gpsActive}
              onValueChange={setGpsActive}
              trackColor={{ false: "#374151", true: "#10b981" }}
              thumbColor={gpsActive ? "#ecfdf5" : "#9ca3af"}
            />
          </View>
        </View>
        <View style={[styles.simulatorRow, { marginTop: 10 }]}>
          <View style={styles.toggleGroup}>
            <Text style={styles.greenDot}>📞</Text>
            <Text style={styles.toggleLabel}>Hands-Free SOS</Text>
            <Switch
              value={sosHandoffMode !== "none"}
              onValueChange={async (enabled) => {
                if (enabled) {
                  if (isDirectSosNativeAvailable() && (!directPerms.sendSms || !directPerms.callPhone)) {
                    const updated = await requestDirectSosPermissions();
                    setDirectPerms(updated);
                  }
                  await setSosHandoffMode(lastHandoffTarget);
                } else {
                  await setSosHandoffMode("none");
                }
              }}
              trackColor={{ false: "#374151", true: "#ec4899" }}
              thumbColor={sosHandoffMode !== "none" ? "#fdf2f8" : "#9ca3af"}
            />
          </View>
          <TouchableOpacity
            onPress={async () => {
              const order: SosHandoffMode[] = isDirectSosNativeAvailable()
                ? ["auto_silent", "silent_sms", "none"]
                : ["call", "sms", "none"];
              const idx = order.indexOf(sosHandoffMode);
              const next = order[(idx + 1) % order.length];
              if (next !== "none" && isDirectSosNativeAvailable() && (!directPerms.sendSms || !directPerms.callPhone)) {
                const updated = await requestDirectSosPermissions();
                setDirectPerms(updated);
              }
              if (next === "auto_silent" || next === "silent_sms") {
                setLastHandoffTarget(next);
              }
              await setSosHandoffMode(next);
            }}
            style={styles.callModePill}
            activeOpacity={0.8}
          >
            <Text style={styles.callModePillText}>
              {sosHandoffMode === "auto_silent"
                ? "Auto: Silent SMS + Call"
                : sosHandoffMode === "silent_sms"
                ? "Auto: Silent SMS Only"
                : sosHandoffMode === "call"
                ? "Handoff: Call Only"
                : sosHandoffMode === "sms"
                ? "Handoff: SMS Only"
                : "Stay in App (Push)"}
            </Text>
          </TouchableOpacity>
        </View>
        {directPerms.nativeAvailable && (!directPerms.sendSms || !directPerms.callPhone) && (
          <TouchableOpacity
            onPress={() => void requestDirectSosPermissions().then(setDirectPerms)}
            style={[styles.callModePill, { marginTop: 8, alignSelf: "flex-start", borderColor: "#f59e0b" }]}
            activeOpacity={0.8}
          >
            <Text style={[styles.callModePillText, { color: "#fde68a" }]}>
              🔓 Tap to allow Hands-Free SMS & Direct Call ({!directPerms.sendSms ? "SMS" : ""}{!directPerms.sendSms && !directPerms.callPhone ? " + " : ""}{!directPerms.callPhone ? "Call" : ""})
            </Text>
          </TouchableOpacity>
        )}
      </View>

      {/* Status Banner */}
      {noInternet || activeIncident?.status === "draft_local" || pendingOutboxCount > 0 ? (
        <View style={[styles.statusBanner, styles.offlineBanner]}>
          <Text style={styles.bannerTitle}>⚠️ NOT SENT — Waiting for Network</Text>
          <Text style={styles.bannerSub}>
            {pendingOutboxCount > 0
              ? `SOS queued in persistent outbox (${pendingOutboxCount} pending). Will auto-sync when network returns.`
              : "SOS queued in local encrypted outbox. Will auto-sync when network returns."}
          </Text>
        </View>
      ) : activeIncident?.status === "acknowledged" || activeIncident?.alert_status === "guardian_acknowledged" ? (
        <View style={[styles.statusBanner, styles.ackBanner]}>
          <Text style={styles.bannerTitle}>🟢 Guardian Acknowledged Alert</Text>
          <Text style={styles.bannerSub}>
            {activeIncident?.acknowledgements?.[0]?.guardian_name || "Mom"} acknowledged your emergency alert.
          </Text>
        </View>
      ) : activeIncident ? (
        <View style={[styles.statusBanner, styles.activeBanner]}>
          <Text style={styles.bannerTitle}>🚨 SOS Alert Broadcasted</Text>
          <Text style={styles.bannerSub}>
            Ready to notify {emergencyContacts.length} saved contact{emergencyContacts.length === 1 ? "" : "s"} ({emergencyContacts.map((c) => c.name).join(", ") || "Guardians"})
          </Text>
        </View>
      ) : (
        <View style={styles.statusBanner}>
          <View style={styles.statusRow}>
            <Text style={styles.statusGreenDot}>🟢</Text>
            <Text style={styles.statusTitle}>Status: Safe & Protected</Text>
          </View>
          <Text style={styles.statusSub}>All safety sensors & guardians active</Text>
        </View>
      )}

      {/* Central Circular SOS Button */}
      {/* onPress removed intentionally: hold (onPressIn/onPressOut) is the sole trigger to prevent double-fire */}
      <View style={styles.sosContainer}>
        <Pressable
          onPressIn={startHold}
          onPressOut={cancelHold}
          style={styles.sosButton}
        >
          <Animated.View style={[styles.progressFill, { width: fillWidth }]} />
          <View style={styles.sosContent}>
            <Text style={styles.sosTitle}>SOS</Text>
            <Text style={styles.sosSubtitle}>HOLD 1.5 SEC FOR HELP</Text>
          </View>
        </Pressable>
      </View>

      {/* Active Incident Resolve + Direct WhatsApp/SMS Alert Bar */}
      {activeIncident && activeIncident.status !== "resolved" && (
        <View style={styles.activeSosActionsBox}>
          <View style={styles.sosShareRow}>
            <TouchableOpacity
              onPress={async () => {
                const list = emergencyContacts.length > 0 ? emergencyContacts : await emergencyContactsService.getContacts();
                const targets = getAlertableRelationContacts(list);
                const msg = buildSOSBroadcastMessage({
                  latitude: location?.latitude ?? NaN,
                  longitude: location?.longitude ?? NaN,
                  incidentId: activeIncident.id,
                  isSosActive: true,
                  senderName: userDisplayName,
                  locationTrail,
                });
                await sendSMSToPhones(targets.map((c) => c.phone), msg);
              }}
              style={[styles.sosDirectBtn, styles.sosSmsDirectBtn]}
              activeOpacity={0.8}
            >
              <Text style={styles.sosDirectBtnText}>✉️ SMS ({getAlertableRelationContacts(emergencyContacts).length})</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={async () => {
                const list = emergencyContacts.length > 0 ? emergencyContacts : await emergencyContactsService.getContacts();
                const primary = getAlertableRelationContacts(list)[0];
                if (!primary) {
                  Alert.alert("No Relation Phone", "Add a guardian or relation phone number in the Guardians tab.");
                  return;
                }
                const ok = await callPhoneNumber(primary.phone);
                if (!ok) Alert.alert("Call Unavailable", `Could not open dialer for ${primary.phone}.`);
              }}
              style={[styles.sosDirectBtn, styles.sosCallDirectBtn]}
              activeOpacity={0.8}
            >
              <Text style={styles.sosDirectBtnText}>
                📞 Call {getAlertableRelationContacts(emergencyContacts)[0]?.name?.split(" ")[0] || "Relation"}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => setShowLiveShareModal(true)}
              style={[styles.sosDirectBtn, styles.sosWaDirectBtn]}
              activeOpacity={0.8}
            >
              <Text style={styles.sosDirectBtnText}>💬 WhatsApp</Text>
            </TouchableOpacity>
          </View>
          <TouchableOpacity onPress={handleResolveIncident} style={styles.resolveBtn}>
            <Text style={styles.resolveBtnText}>✅ Mark Myself Safe & Resolve SOS</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* 4 Quick Action Cards Grid (2x2) */}
      <View style={styles.quickGrid}>
        <TouchableOpacity onPress={() => router.push("/journey" as any)} style={styles.quickCard}>
          <Text style={styles.cardIcon}>🚗</Text>
          <Text style={styles.cardTitle}>Safe Journey</Text>
          <Text style={styles.cardSub}>ETA & Check-in alerts</Text>
        </TouchableOpacity>

        <TouchableOpacity onPress={() => router.push("/triggers" as any)} style={styles.quickCard}>
          <Text style={styles.cardIcon}>📱</Text>
          <Text style={styles.cardTitle}>Shake Alert</Text>
          <Text style={styles.cardSub}>Gesture countdown</Text>
        </TouchableOpacity>

        <TouchableOpacity onPress={() => router.push("/triggers" as any)} style={styles.quickCard}>
          <Text style={styles.cardIcon}>🗣️</Text>
          <Text style={styles.cardTitle}>Voice Trigger</Text>
          <Text style={styles.cardSub}>"Help" / "Bachao"</Text>
        </TouchableOpacity>

        <TouchableOpacity onPress={() => router.push("/incident" as any)} style={styles.quickCard}>
          <Text style={styles.cardIcon}>📋</Text>
          <Text style={styles.cardTitle}>Guardian Log</Text>
          <Text style={styles.cardSub}>Ack & Status sync</Text>
        </TouchableOpacity>
      </View>

      {/* Live GPS Map & Travelled Trace Section */}
      <View style={styles.radarSection}>
        <View style={styles.radarHeader}>
          <Text style={styles.radarTitle}>▶ Live Map & Travelled Trace</Text>
          <TouchableOpacity
            onPress={() => router.push("/offline-maps" as any)}
            style={styles.offlineManageBtn}
            activeOpacity={0.8}
          >
            <Text style={styles.offlineManageBtnText}>🗺️ Offline Maps</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.liveShareToggleRow}>
          <View style={{ flex: 1, paddingRight: 10 }}>
            <Text style={styles.liveShareToggleTitle}>Share live location with guardians</Text>
            <Text style={styles.liveShareToggleSub}>
              {activeIncident && activeIncident.status !== "resolved"
                ? "🚨 Emergency SOS sharing active in database"
                : shareLocationEnabled
                ? lastLiveSyncedAt
                  ? "🟢 Syncing live position to guardian portal"
                  : "🟢 Live sharing enabled"
                : hasPendingLiveFix
                ? "📡 Queued latest fix until network returns"
                : "Off by default until SOS or toggled on"}
            </Text>
          </View>
          <Switch
            value={shareLocationEnabled}
            onValueChange={handleToggleLiveShare}
            trackColor={{ false: "#374151", true: "#10b981" }}
            thumbColor={shareLocationEnabled ? "#ecfdf5" : "#9ca3af"}
          />
        </View>

        <Text style={styles.coordText}>
          Coordinates: {location ? `${location.latitude.toFixed(4)}, ${location.longitude.toFixed(4)}` : "📍 Locating Device GPS..."}
        </Text>
        <Text style={styles.accuracyText}>
          {location ? `Accuracy: ±${Math.round(location.accuracy || 12)}m • Trace: ${locationTrail.length} pts` : "Awaiting device satellite fix..."}
        </Text>

        {/* Native MapLibre Street Map + Travelled Location Trace */}
        <SafetyMap
          latitude={location?.latitude}
          longitude={location?.longitude}
          accuracy={location?.accuracy || 12}
          locationTrail={locationTrail}
          safetyZones={safetyZones}
          isSosActive={!!activeIncident && activeIncident.status !== "resolved"}
          height={310}
          onOpenMapManager={() => router.push("/offline-maps" as any)}
          onSendLocation={() => setShowLiveShareModal(true)}
          onInteractionChange={setMapInteracting}
        />

        {/* Quick Action Buttons */}
        <View style={styles.quickActionsBar}>
          <TouchableOpacity
            onPress={() => setShowEvidenceModal(true)}
            activeOpacity={0.8}
            style={[styles.quickActionBtn, styles.evidenceBtn]}
          >
            <Text style={styles.quickActionIcon}>🎥</Text>
            <Text style={styles.quickActionLabel}>Evidence</Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => setShowLiveShareModal(true)}
            activeOpacity={0.8}
            style={[styles.quickActionBtn, styles.liveShareBtn]}
          >
            <Text style={styles.quickActionIcon}>📡</Text>
            <Text style={styles.quickActionLabel}>Send Location</Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => setShowHazardModal(true)}
            activeOpacity={0.8}
            style={[styles.quickActionBtn, styles.pinHazardBtn]}
          >
            <Text style={styles.quickActionIcon}>📍</Text>
            <Text style={styles.quickActionLabel}>Pin Zone</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* 3-Second Cancellation Modal */}
      <Modal visible={showCountdown} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>🚨 SOS TRIGGERED</Text>
            <Text style={styles.modalSub}>
              Broadcasting incident & live coordinates to your guardians in:
            </Text>

            <View style={styles.countdownBadge}>
              <Text style={styles.countdownNumber}>{countdownSeconds}</Text>
              <Text style={styles.countdownUnit}>SEC</Text>
            </View>

            <View style={styles.modalActions}>
              <TouchableOpacity onPress={cancelCountdownModal} style={styles.cancelBtn}>
                <Text style={styles.cancelBtnText}>CANCEL ALERT</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  cancelCountdownModal();
                  fireSOSAlert("manual");
                }}
                style={styles.sendNowBtn}
              >
                <Text style={styles.sendNowBtnText}>SEND NOW ⚡</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* bSafe Emergency Evidence Camera Viewfinder Modal */}
      <EvidenceRecorderModal
        visible={showEvidenceModal}
        onClose={() => setShowEvidenceModal(false)}
        incidentId={activeIncident?.id}
        latitude={location?.latitude || 28.6139}
        longitude={location?.longitude || 77.2090}
      />

      {/* Real-Time Trusted Network Live Share & Trace Modal */}
      <LiveShareModal
        visible={showLiveShareModal}
        onClose={() => setShowLiveShareModal(false)}
        incidentId={activeIncident?.id}
        isSosActive={!!activeIncident && activeIncident.status !== "resolved"}
        locationTrail={locationTrail}
        latitude={location?.latitude || 28.6139}
        longitude={location?.longitude || 77.2090}
      />

      <ReportHazardModal
        visible={showHazardModal}
        onClose={() => setShowHazardModal(false)}
        latitude={location?.latitude || 28.6139}
        longitude={location?.longitude || 77.2090}
        onHazardReported={(hazard) => setSafetyZones((prev) => [hazard, ...prev])}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#080d1a"
  },
  contentContainer: {
    paddingHorizontal: 16,
    paddingTop: 54,
    paddingBottom: 40
  },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center"
  },
  brandContainer: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6
  },
  shieldIcon: {
    fontSize: 20
  },
  brandTitle: {
    color: "#ec4899",
    fontSize: 18,
    fontWeight: "900"
  },
  guardiansLink: {
    paddingVertical: 4,
    paddingHorizontal: 8
  },
  guardiansLinkText: {
    color: "#38bdf8",
    fontSize: 14,
    fontWeight: "700"
  },
  greetingTitle: {
    color: "#FFFFFF",
    fontSize: 24,
    fontWeight: "800",
    marginTop: 6,
    marginBottom: 14
  },
  simulatorCard: {
    backgroundColor: "#0d1527",
    borderWidth: 1,
    borderColor: "#1e293b",
    borderRadius: 16,
    padding: 14,
    marginBottom: 14
  },
  simulatorHeader: {
    color: "#ec4899",
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.5,
    marginBottom: 10
  },
  simulatorRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center"
  },
  toggleGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6
  },
  redDot: { fontSize: 12 },
  greenDot: { fontSize: 12 },
  toggleLabel: {
    color: "#94a3b8",
    fontSize: 12,
    fontWeight: "600"
  },
  statusBanner: {
    backgroundColor: "#072026",
    borderWidth: 1,
    borderColor: "#0f766e",
    borderRadius: 18,
    padding: 16,
    marginBottom: 20
  },
  offlineBanner: {
    backgroundColor: "#451a03",
    borderColor: "#d97706"
  },
  activeBanner: {
    backgroundColor: "#450a0a",
    borderColor: "#dc2626"
  },
  ackBanner: {
    backgroundColor: "#022c22",
    borderColor: "#059669"
  },
  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8
  },
  statusGreenDot: { fontSize: 14 },
  statusTitle: {
    color: "#ffffff",
    fontSize: 16,
    fontWeight: "800"
  },
  bannerTitle: {
    color: "#ffffff",
    fontSize: 15,
    fontWeight: "800"
  },
  statusSub: {
    color: "#94a3b8",
    fontSize: 12,
    marginTop: 4
  },
  bannerSub: {
    color: "#cbd5e1",
    fontSize: 12,
    marginTop: 4
  },
  sosContainer: {
    alignItems: "center",
    justifyContent: "center",
    marginVertical: 12
  },
  sosButton: {
    width: 220,
    height: 220,
    borderRadius: 110,
    backgroundColor: "#ef4444",
    justifyContent: "center",
    alignItems: "center",
    shadowColor: "#ef4444",
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.75,
    shadowRadius: 20,
    elevation: 15,
    overflow: "hidden"
  },
  progressFill: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    backgroundColor: "rgba(255, 255, 255, 0.3)"
  },
  sosContent: {
    alignItems: "center",
    justifyContent: "center"
  },
  sosTitle: {
    color: "#FFFFFF",
    fontSize: 44,
    fontWeight: "900",
    letterSpacing: 2
  },
  sosSubtitle: {
    color: "#fecaca",
    fontSize: 10,
    fontWeight: "800",
    marginTop: 4,
    letterSpacing: 0.5
  },
  resolveBtn: {
    backgroundColor: "#064e3b",
    paddingVertical: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#34d399",
    alignItems: "center",
    marginVertical: 12
  },
  resolveBtnText: {
    color: "#d1fae5",
    fontWeight: "800",
    fontSize: 14
  },
  activeSosActionsBox: {
    marginVertical: 8,
    gap: 8
  },
  sosShareRow: {
    flexDirection: "row",
    gap: 10
  },
  sosDirectBtn: {
    flex: 1,
    paddingVertical: 13,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center"
  },
  sosSmsDirectBtn: {
    backgroundColor: "#0369a1"
  },
  sosCallDirectBtn: {
    backgroundColor: "#b91c1c"
  },
  sosWaDirectBtn: {
    backgroundColor: "#15803d"
  },
  callModePill: {
    backgroundColor: "#1e293b",
    borderWidth: 1,
    borderColor: "#334155",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10
  },
  callModePillText: {
    color: "#38bdf8",
    fontSize: 11,
    fontWeight: "800"
  },
  sosDirectBtnText: {
    color: "#ffffff",
    fontWeight: "900",
    fontSize: 13
  },
  quickGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    marginVertical: 14,
    gap: 10
  },
  quickCard: {
    width: "48%",
    backgroundColor: "#0d1527",
    borderWidth: 1,
    borderColor: "#1e293b",
    borderRadius: 18,
    padding: 16,
    minHeight: 100
  },
  cardIcon: {
    fontSize: 22,
    marginBottom: 8
  },
  cardTitle: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "800",
    marginBottom: 4
  },
  cardSub: {
    color: "#64748b",
    fontSize: 12
  },
  radarSection: {
    marginTop: 10,
    marginBottom: 20
  },
  radarHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 6
  },
  radarTitle: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "800"
  },
  offlineManageBtn: {
    backgroundColor: "#1e3a8a",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#38bdf8"
  },
  offlineManageBtnText: {
    color: "#38bdf8",
    fontSize: 12,
    fontWeight: "800"
  },
  activeBadge: {
    backgroundColor: "#0284c7",
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 12
  },
  activeBadgeText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "700"
  },
  coordText: {
    color: "#94a3b8",
    fontSize: 13,
    marginTop: 2
  },
  accuracyText: {
    color: "#64748b",
    fontSize: 12,
    marginTop: 2,
    marginBottom: 12
  },
  radarMapBox: {
    backgroundColor: "#0c1a30",
    borderWidth: 1,
    borderColor: "#1e3a8a",
    borderRadius: 20,
    paddingVertical: 32,
    alignItems: "center",
    justifyContent: "center"
  },
  mapPin: {
    fontSize: 28,
    marginBottom: 6
  },
  mapTrackingTitle: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "800"
  },
  mapTrackingSub: {
    color: "#64748b",
    fontSize: 12,
    marginTop: 4
  },
  quickActionsBar: {
    flexDirection: "row",
    gap: 8,
    marginTop: 12,
    marginBottom: 16
  },
  quickActionBtn: {
    flex: 1,
    paddingVertical: 12,
    paddingHorizontal: 8,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1
  },
  evidenceBtn: {
    backgroundColor: "#1e1b4b",
    borderColor: "#6366f1"
  },
  liveShareBtn: {
    backgroundColor: "#082f49",
    borderColor: "#0284c7"
  },
  pinHazardBtn: {
    backgroundColor: "#311029",
    borderColor: "#ec4899"
  },
  quickActionIcon: {
    fontSize: 18,
    marginBottom: 4
  },
  quickActionLabel: {
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "800",
    textAlign: "center"
  },
  safetyScoreCard: {
    backgroundColor: "#0d1527",
    borderWidth: 1,
    borderColor: "#1e3a8a",
    borderRadius: 18,
    padding: 16,
    marginBottom: 10
  },
  safetyScoreHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 8
  },
  safetyScoreTag: {
    color: "#38bdf8",
    fontSize: 10,
    fontWeight: "900",
    letterSpacing: 0.5
  },
  safetyScoreTitle: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "800",
    marginTop: 2
  },
  scoreBadgeCircle: {
    flexDirection: "row",
    alignItems: "baseline",
    backgroundColor: "#064e3b",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#10b981"
  },
  scoreBadgeNum: {
    color: "#34d399",
    fontSize: 20,
    fontWeight: "900"
  },
  scoreBadgeMax: {
    color: "#a7f3d0",
    fontSize: 11,
    fontWeight: "700"
  },
  safetyScoreSummary: {
    color: "#94a3b8",
    fontSize: 12,
    lineHeight: 16,
    marginBottom: 12
  },
  safetyParamGrid: {
    flexDirection: "row",
    justifyContent: "space-between",
    backgroundColor: "#090e1d",
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#1e293b"
  },
  paramItem: {
    alignItems: "center"
  },
  paramEmoji: {
    fontSize: 14
  },
  paramLabel: {
    color: "#64748b",
    fontSize: 9,
    fontWeight: "700",
    marginTop: 2
  },
  paramVal: {
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "800",
    marginTop: 1
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(3, 7, 18, 0.85)",
    justifyContent: "center",
    alignItems: "center",
    padding: 24
  },
  modalContent: {
    width: "100%",
    maxWidth: 340,
    backgroundColor: "#0d1527",
    borderRadius: 24,
    borderWidth: 2,
    borderColor: "#ef4444",
    padding: 24,
    alignItems: "center"
  },
  modalTitle: {
    color: "#ef4444",
    fontSize: 22,
    fontWeight: "900",
    marginBottom: 8
  },
  modalSub: {
    color: "#94a3b8",
    fontSize: 13,
    textAlign: "center",
    marginBottom: 20
  },
  countdownBadge: {
    width: 90,
    height: 90,
    borderRadius: 45,
    backgroundColor: "#7f1d1d",
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 24,
    borderWidth: 3,
    borderColor: "#ef4444"
  },
  countdownNumber: {
    color: "#FFFFFF",
    fontSize: 36,
    fontWeight: "900"
  },
  countdownUnit: {
    color: "#fecaca",
    fontSize: 10,
    fontWeight: "700"
  },
  modalActions: {
    flexDirection: "row",
    gap: 12,
    width: "100%"
  },
  cancelBtn: {
    flex: 1,
    backgroundColor: "#334155",
    paddingVertical: 12,
    borderRadius: 14,
    alignItems: "center"
  },
  cancelBtnText: {
    color: "#FFFFFF",
    fontWeight: "700",
    fontSize: 13
  },
  sendNowBtn: {
    flex: 1,
    backgroundColor: "#ef4444",
    paddingVertical: 12,
    borderRadius: 14,
    alignItems: "center"
  },
  sendNowBtnText: {
    color: "#FFFFFF",
    fontWeight: "800",
    fontSize: 13
  },
  signOutHeaderBtn: {
    backgroundColor: "#1e293b",
    borderWidth: 1,
    borderColor: "#334155",
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 12,
  },
  signOutHeaderBtnText: {
    color: "#fca5a5",
    fontSize: 11,
    fontWeight: "700",
  },
  liveShareToggleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "#0d1527",
    borderWidth: 1,
    borderColor: "#1e293b",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 10,
  },
  liveShareToggleTitle: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "700",
  },
  liveShareToggleSub: {
    color: "#94a3b8",
    fontSize: 11,
    marginTop: 2,
  }
});
