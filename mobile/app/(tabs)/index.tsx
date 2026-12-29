import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  AppState,
  InteractionManager,
  Modal,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import * as Location from "expo-location";
import * as Haptics from "expo-haptics";
import { Audio } from "expo-av";
import { Ionicons } from "@expo/vector-icons";
import { APP_RUNTIME_VERSION, APP_VERSION } from "../../src/config/app-config";
import {
  IncidentResponse,
  SOS_CREATE_TIMEOUT_MS,
  createIncidentAPI,
  fetchBackendCapabilitiesAPI,
  fetchGuardiansAPI,
  fetchIncidentAPI,
  fetchLiveLocationStatusAPI,
  resolveIncidentAPI,
  sendLocationAPI,
  setLiveSharingAPI,
} from "../../src/services/api";
import {
  buildLiveLocationPayload,
  liveLocationController,
  shouldCollectLocation,
} from "../../src/services/live-location";
import { OutboxItem, offlineOutbox } from "../../src/services/offline-outbox";
import { shakeDetector } from "../../src/services/shake-detector";
import { useAuth } from "../../src/context/AuthContext";
import { SafetyMap } from "../../src/components/SafetyMap";
import { EvidenceRecorderModal } from "../../src/components/EvidenceRecorderModal";
import { LiveShareModal } from "../../src/components/LiveShareModal";
import { ReportHazardModal } from "../../src/components/ReportHazardModal";
import { DiagnosticsModal } from "../../src/components/DiagnosticsModal";
import { HandsFreeWizardModal } from "../../src/components/HandsFreeWizardModal";
import {
  MidnightSOSControl,
  SosControlState,
} from "../../src/components/safety/MidnightSOSControl";
import { AlertStatusTimeline } from "../../src/components/safety/AlertStatusTimeline";
import { SafetyHazardReport, safetyRadarService } from "../../src/services/safety-radar";
import { generateSecureUUID } from "../../src/utils/uuid";
import {
  EmergencyContact,
  SosHandoffMode,
  buildSOSBroadcastMessage,
  callPhoneNumber,
  emergencyContactsService,
  getAlertableRelationContacts,
  hasConsentedEmergencyContact,
  resolveAndSyncHandoffMode,
  sendSMSToPhones,
  setSosHandoffMode,
  subscribeSosHandoffMode,
  triggerAutomaticRelationAlerts,
} from "../../src/services/emergency-contacts";
import {
  isDirectSosNativeAvailable,
} from "../../src/services/direct-sos";
import {
  sosDiagnostics,
  SosDiagnosticsSnapshot,
} from "../../src/services/sos-diagnostics";
import { locationTrailService, TrailPoint } from "../../src/services/location-trail";
import { evaluateAlertTiers } from "../../src/services/alert-tiers";
import { executeOptimisticIncidentResolve } from "../../src/services/incident-resolve";
import { Colors, FontFamily, Radii, Spacing, TouchTarget } from "../../src/theme/tokens";

export default function HomeScreen() {
  const router = useRouter();
  const { user, session, isDemoSession, signOut } = useAuth();
  const userDisplayName =
    user?.user_metadata?.display_name || user?.email?.split("@")[0] || "User";

  const [location, setLocation] = useState<{
    latitude: number;
    longitude: number;
    accuracy?: number | null;
  } | null>(null);
  const [localityLabel, setLocalityLabel] = useState<string>("Acquiring location...");
  const [activeIncident, setActiveIncident] = useState<IncidentResponse | null>(null);
  const activeIncidentRef = useRef<IncidentResponse | null>(null);
  const [shareLocationEnabled, setShareLocationEnabled] = useState(false);
  const [hasPendingLiveFix, setHasPendingLiveFix] = useState(false);
  const [lastLiveSyncedAt, setLastLiveSyncedAt] = useState<string | null>(null);
  const shareLocationEnabledRef = useRef(false);
  const sessionRef = useRef(session);
  const userRef = useRef(user);

  const [diag, setDiag] = useState<SosDiagnosticsSnapshot>(sosDiagnostics.getSnapshot());
  const diagRef = useRef<SosDiagnosticsSnapshot>(diag);

  // Modals & UI
  const [showEvidenceModal, setShowEvidenceModal] = useState(false);
  const [showLiveShareModal, setShowLiveShareModal] = useState(false);
  const [showHazardModal, setShowHazardModal] = useState(false);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [showHandsFreeWizard, setShowHandsFreeWizard] = useState(false);
  const [wizardInitialTab, setWizardInitialTab] = useState<"setup" | "install_safety">("setup");
  const [mapInteracting, setMapInteracting] = useState(false);

  const [sosHandoffMode, setSosHandoffModeState] = useState<SosHandoffMode>("none");
  const sosHandoffModeRef = useRef<SosHandoffMode>(sosHandoffMode);
  const [lastSosDispatchMessage, setLastSosDispatchMessage] = useState<string | null>(null);
  const [showTierDetails, setShowTierDetails] = useState(false);

  const [emergencyContacts, setEmergencyContacts] = useState<EmergencyContact[]>([]);
  const [acceptedCloudGuardiansCount, setAcceptedCloudGuardiansCount] = useState<number>(0);
  const emergencyContactsRef = useRef<EmergencyContact[]>([]);
  const acceptedCloudGuardiansCountRef = useRef<number>(0);
  const [safetyZones, setSafetyZones] = useState<SafetyHazardReport[]>([]);
  const [locationTrail, setLocationTrail] = useState<TrailPoint[]>([]);
  const [outboxItems, setOutboxItems] = useState<OutboxItem[]>([]);

  const [sirenPlaying, setSirenPlaying] = useState(false);
  const soundRef = useRef<Audio.Sound | null>(null);
  const sirenDesiredRef = useRef(false);
  const resolvedIdsRef = useRef<Set<string>>(new Set());

  const [showCountdown, setShowCountdown] = useState(false);
  const [countdownSeconds, setCountdownSeconds] = useState(3);
  const countdownTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const isSosFiringRef = useRef(false);
  const startCountdownRef = useRef<(triggerType?: "manual" | "shake" | "voice") => void>(() => {});
  const fireSOSAlertRef = useRef<(triggerType?: "manual" | "shake" | "voice") => Promise<void>>(
    async () => {}
  );
  const lastGeocodedRef = useRef<string | null>(null);

  const simulatedOffline = diag.simulatedOffline;
  const gpsAllowed = !diag.simulatedGpsOff;

  useEffect(() => {
    shareLocationEnabledRef.current = shareLocationEnabled;
  }, [shareLocationEnabled]);

  useEffect(() => {
    diagRef.current = diag;
  }, [diag]);

  useEffect(() => {
    sessionRef.current = session;
    userRef.current = user;
  }, [session, user]);

  useEffect(() => {
    activeIncidentRef.current = activeIncident;
  }, [activeIncident]);

  useEffect(() => {
    emergencyContactsRef.current = emergencyContacts;
  }, [emergencyContacts]);

  useEffect(() => {
    acceptedCloudGuardiansCountRef.current = acceptedCloudGuardiansCount;
  }, [acceptedCloudGuardiansCount]);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      const token = sessionRef.current?.access_token;
      if (!token || token === "mock-demo-access-token" || diagRef.current.simulatedOffline) {
        setAcceptedCloudGuardiansCount(0);
        acceptedCloudGuardiansCountRef.current = 0;
        return () => {
          active = false;
        };
      }
      void fetchGuardiansAPI().then((rows) => {
        if (!active) return;
        const count = Array.isArray(rows)
          ? rows.filter((r: any) => !r?.revoked_at && (!r?.status || r.status === "accepted")).length
          : 0;
        setAcceptedCloudGuardiansCount(count);
        acceptedCloudGuardiansCountRef.current = count;
      });
      return () => {
        active = false;
      };
    }, [session?.access_token, isDemoSession, simulatedOffline])
  );

  useEffect(() => {
    const unsubDiag = sosDiagnostics.subscribe((next) => {
      diagRef.current = next;
      setDiag(next);
    });
    const unsubOutbox = offlineOutbox.subscribe(setOutboxItems);
    const unsubShake = shakeDetector.subscribeShake(() => {
      if (!activeIncidentRef.current) {
        router.navigate("/(tabs)" as any);
        startCountdownRef.current("shake");
      }
    });
    const unsubHandoff = subscribeSosHandoffMode((mode) => {
      sosHandoffModeRef.current = mode;
      setSosHandoffModeState(mode);
    });
    const unsubContacts = emergencyContactsService.subscribe(setEmergencyContacts);
    const unsubTrail = locationTrailService.subscribe(setLocationTrail);

    // Seed initial position from REAL last-known stored fix (never fake Delhi coords)
    void locationTrailService.getLastKnownStoredPoint().then((stored) => {
      if (stored) {
        setLocation((prev) =>
          prev ?? {
            latitude: stored.latitude,
            longitude: stored.longitude,
            accuracy: stored.accuracy,
          }
        );
      }
    });

    void liveLocationController.loadPendingFix().then((fix) => {
      setHasPendingLiveFix(Boolean(fix));
    });

    const token = session?.access_token;
    if (token && token !== "mock-demo-access-token") {
      void fetchLiveLocationStatusAPI().then((status) => {
        if (status?.is_sharing && status.mode === "normal") {
          setShareLocationEnabled(true);
        }
      });
      void fetchBackendCapabilitiesAPI();
    }

    // Calmly check handoff migration without looping permission prompts
    void resolveAndSyncHandoffMode();

    return () => {
      unsubDiag();
      unsubOutbox();
      unsubShake();
      unsubHandoff();
      unsubContacts();
      unsubTrail();
      sirenDesiredRef.current = false;
      const snd = soundRef.current;
      soundRef.current = null;
      if (snd) {
        void snd.stopAsync().then(() => snd.unloadAsync()).catch(() => {});
      }
      if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
    };
  }, []);

  // Refresh hazards whenever demo toggle or location changes
  useEffect(() => {
    let active = true;
    void safetyRadarService
      .syncCommunityHazardsFromBackend(location?.latitude, location?.longitude, {
        includeDemo: diag.showDemoHazards,
      })
      .then((zones) => {
        if (active) setSafetyZones(zones);
      });
    return () => {
      active = false;
    };
  }, [diag.showDemoHazards, location?.latitude, location?.longitude]);

  // Reverse-geocode area name for privacy on Home screen (avoid showing raw lat/long)
  useEffect(() => {
    if (!location || !gpsAllowed) return;
    const key = `${location.latitude.toFixed(3)},${location.longitude.toFixed(3)}`;
    if (key === lastGeocodedRef.current) return;
    lastGeocodedRef.current = key;

    let active = true;
    Location.reverseGeocodeAsync({
      latitude: location.latitude,
      longitude: location.longitude,
    })
      .then((places) => {
        if (!active) return;
        const p = places?.[0];
        if (p) {
          const area = [p.district || p.subregion || p.street, p.city].filter(Boolean).join(", ");
          setLocalityLabel(area || p.region || "Location locked");
        } else {
          setLocalityLabel("Location locked");
        }
      })
      .catch(() => {
        if (active) setLocalityLabel("Location locked");
      });

    return () => {
      active = false;
    };
  }, [location, gpsAllowed]);

  // Watch live GPS
  useEffect(() => {
    let subscription: Location.LocationSubscription | null = null;
    let isMounted = true;

    const startWatching = async () => {
      if (!gpsAllowed) {
        setLocalityLabel("GPS simulator disabled");
        return;
      }
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status !== "granted" || !isMounted) {
          setLocalityLabel("Location permission needed");
          return;
        }

        const initial = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.High,
        });
        if (initial?.coords && isMounted) {
          setLocation(initial.coords);
          void locationTrailService.addPoint({
            latitude: initial.coords.latitude,
            longitude: initial.coords.longitude,
            accuracy: initial.coords.accuracy,
          });
          void syncLiveLocationFix(initial.coords);
        }

        subscription = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.High,
            distanceInterval: 10,
            timeInterval: 5000,
          },
          (pos) => {
            if (!isMounted || !pos?.coords) return;
            setLocation(pos.coords);
            void locationTrailService.addPoint({
              latitude: pos.coords.latitude,
              longitude: pos.coords.longitude,
              accuracy: pos.coords.accuracy,
            });
            void syncLiveLocationFix(pos.coords);
          }
        );
      } catch {
        if (isMounted) setLocalityLabel("GPS signal unavailable");
      }
    };

    void startWatching();
    return () => {
      isMounted = false;
      subscription?.remove();
    };
  }, [gpsAllowed]);

  const drainOutboxAndPendingFixes = useCallback(async () => {
    if (diagRef.current.simulatedOffline || isDemoSession) return;
    const { synced, resolvedIds } = await offlineOutbox.sync();
    if (synced && synced.length > 0) {
      for (const item of synced) {
        if (
          resolvedIdsRef.current.has(item.id) ||
          resolvedIdsRef.current.has(item.client_event_id)
        ) {
          const ok = await resolveIncidentAPI(item.id);
          if (!ok) {
            await offlineOutbox.enqueueResolve(item.id, item.client_event_id);
          }
        }
      }
      const stillActive = synced.find(
        (item) =>
          !resolvedIdsRef.current.has(item.id) &&
          !resolvedIdsRef.current.has(item.client_event_id)
      );
      if (
        stillActive &&
        (!activeIncidentRef.current ||
          activeIncidentRef.current.client_event_id === stillActive.client_event_id)
      ) {
        activeIncidentRef.current = stillActive;
        setActiveIncident(stillActive);
      }
    }
    if (resolvedIds.length > 0 && !activeIncidentRef.current) {
      setLastSosDispatchMessage("Marked safe — queued server resolve synced.");
    }
    const pendingFix = await liveLocationController.loadPendingFix();
    if (pendingFix) {
      const flushed = await liveLocationController.flushPendingFix(
        () => diagRef.current.simulatedOffline
      );
      setHasPendingLiveFix(!flushed);
      if (flushed) setLastLiveSyncedAt(new Date().toISOString());
    }
  }, [isDemoSession]);

  // Auto-drain outbox when simulatedOffline flips off, app returns to foreground, or retry backoff matures
  useEffect(() => {
    if (simulatedOffline) return;
    void drainOutboxAndPendingFixes();
  }, [simulatedOffline, drainOutboxAndPendingFixes]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        void drainOutboxAndPendingFixes();
      }
    });
    return () => sub.remove();
  }, [drainOutboxAndPendingFixes]);

  useEffect(() => {
    if (simulatedOffline || isDemoSession || outboxItems.length === 0) return;
    const now = Date.now();
    let nextDelay = 15000;
    for (const item of outboxItems) {
      if (item.next_retry_at) {
        const ts = Date.parse(item.next_retry_at);
        if (Number.isFinite(ts)) {
          nextDelay = Math.min(nextDelay, Math.max(2000, ts - now));
        }
      }
    }
    const timer = setTimeout(() => {
      void drainOutboxAndPendingFixes();
    }, nextDelay);
    return () => clearTimeout(timer);
  }, [outboxItems, simulatedOffline, isDemoSession, drainOutboxAndPendingFixes]);

  const syncLiveLocationFix = async (coords: {
    latitude: number;
    longitude: number;
    accuracy?: number | null;
  }) => {
    const token = sessionRef.current?.access_token;
    const currentUser = userRef.current;
    const isSosActiveNow = Boolean(
      activeIncidentRef.current && activeIncidentRef.current.status !== "resolved"
    );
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
      offlineSimulated: diagRef.current.simulatedOffline,
      onQueueChanged: (hasPending) => setHasPendingLiveFix(hasPending),
    });
    if (sent) {
      setLastLiveSyncedAt(new Date().toISOString());
    } else if (!diagRef.current.simulatedOffline) {
      liveLocationController.scheduleRetry(
        (synced) => {
          if (synced) {
            setHasPendingLiveFix(false);
            setLastLiveSyncedAt(new Date().toISOString());
          }
        },
        () => diagRef.current.simulatedOffline
      );
    }
  };

  const handleToggleLiveShare = async (next: boolean) => {
    if (isDemoSession) {
      Alert.alert("Demo mode", "Live guardian sharing requires a signed-in account.");
      return;
    }
    setShareLocationEnabled(next);
    shareLocationEnabledRef.current = next;
    if (!diagRef.current.simulatedOffline) {
      await setLiveSharingAPI(next);
    }
    if (next && location && gpsAllowed) {
      await syncLiveLocationFix(location);
    }
  };

  // Poll active incident status from backend
  useEffect(() => {
    if (!activeIncident || activeIncident.status === "resolved") return;
    const targetId = activeIncident.id;
    const interval = setInterval(async () => {
      if (diagRef.current.simulatedOffline || isDemoSession) return;
      if (resolvedIdsRef.current.has(targetId) || activeIncidentRef.current?.id !== targetId) return;
      if (activeIncident.status === "draft_local") {
        const { synced } = await offlineOutbox.sync();
        if (synced.length > 0) {
          const item = synced[0];
          if (
            resolvedIdsRef.current.has(item.id) ||
            resolvedIdsRef.current.has(item.client_event_id)
          ) {
            const ok = await resolveIncidentAPI(item.id);
            if (!ok) {
              await offlineOutbox.enqueueResolve(item.id, item.client_event_id);
            }
          } else if (
            !activeIncidentRef.current ||
            activeIncidentRef.current.client_event_id === item.client_event_id
          ) {
            activeIncidentRef.current = item;
            setActiveIncident(item);
          }
        }
        return;
      }
      const updated = await fetchIncidentAPI(targetId);
      if (
        updated &&
        !resolvedIdsRef.current.has(updated.id) &&
        activeIncidentRef.current?.id === updated.id
      ) {
        setActiveIncident(updated);
      }

      if (activeIncidentRef.current?.id === targetId && !diagRef.current.simulatedGpsOff && location) {
        await sendLocationAPI(targetId, {
          latitude: location.latitude,
          longitude: location.longitude,
          accuracy_m: location.accuracy || 10,
          captured_at: new Date().toISOString(),
        });
      }
    }, 4000);
    return () => clearInterval(interval);
  }, [activeIncident, location, isDemoSession]);

  const stopSirenImmediate = () => {
    sirenDesiredRef.current = false;
    setSirenPlaying(false);
    const currentSound = soundRef.current;
    soundRef.current = null;
    if (currentSound) {
      void currentSound
        .stopAsync()
        .catch(() => {})
        .then(() => currentSound.unloadAsync().catch(() => {}));
    }
  };

  const toggleSiren = async () => {
    try {
      if (sirenPlaying || sirenDesiredRef.current) {
        stopSirenImmediate();
      } else {
        sirenDesiredRef.current = true;
        setSirenPlaying(true);
        const { sound } = await Audio.Sound.createAsync(require("../../assets/siren.wav"));
        // If user tapped "I am safe" while siren audio was still loading, abort playback immediately
        if (!sirenDesiredRef.current) {
          void sound.unloadAsync().catch(() => {});
          return;
        }
        soundRef.current = sound;
        await sound.setIsLoopingAsync(true);
        await sound.playAsync();
      }
    } catch {
      sirenDesiredRef.current = false;
      setSirenPlaying(false);
      Alert.alert("Siren unavailable", "Could not start siren audio on this device.");
    }
  };

  const startCountdown = (triggerType: "manual" | "shake" | "voice" = "manual") => {
    if (
      !hasConsentedEmergencyContact(
        emergencyContactsRef.current,
        acceptedCloudGuardiansCountRef.current
      )
    ) {
      setLastSosDispatchMessage(
        "Add an emergency contact first before arming SOS (Call 112 opens dialer anytime)."
      );
      Alert.alert(
        "Add an emergency contact first",
        "SOS requires at least one consented guardian contact. Call 112 remains available anytime.",
        [
          { text: "Cancel", style: "cancel" },
          { text: "Add contact", onPress: () => router.push("/guardians" as any) },
        ]
      );
      return;
    }

    setCountdownSeconds(3);
    setShowCountdown(true);
    if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);

    countdownTimerRef.current = setInterval(() => {
      setCountdownSeconds((prev) => {
        if (prev <= 1) {
          if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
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
    if (isSosFiringRef.current) return;

    const hasSyncConsent = hasConsentedEmergencyContact(
      emergencyContactsRef.current,
      acceptedCloudGuardiansCountRef.current
    );
    if (!hasSyncConsent) {
      const currentContacts = await emergencyContactsService.getContacts();
      if (!hasConsentedEmergencyContact(currentContacts, acceptedCloudGuardiansCountRef.current)) {
        setLastSosDispatchMessage("Add an emergency contact first before sending SOS.");
        Alert.alert(
          "Add an emergency contact first",
          "SOS alerts require at least one consented guardian contact.",
          [
            { text: "Cancel", style: "cancel" },
            { text: "Add contact", onPress: () => router.push("/guardians" as any) },
          ]
        );
        return;
      }
    }

    isSosFiringRef.current = true;
    setLastSosDispatchMessage(null);

    const clientEventId = generateSecureUUID();
    const occurredAt = new Date().toISOString();
    if (!sirenDesiredRef.current) void toggleSiren();

    const backendTrigger: "manual" | "shake" | "voice_keyword" | "missed_check_in" | "other" =
      triggerType === "voice" ? "voice_keyword" : triggerType === "shake" ? "shake" : "manual";

    const payload = {
      client_event_id: clientEventId,
      trigger: backendTrigger,
      occurred_at: occurredAt,
      location:
        !diagRef.current.simulatedGpsOff && location
          ? {
              latitude: location.latitude,
              longitude: location.longitude,
              accuracy_m: location.accuracy || 10,
              captured_at: occurredAt,
            }
          : undefined,
      share_location: true,
    };

    // 1. Immediately (synchronously) display optimistic local SOS state
    const localIncident: IncidentResponse = {
      id: clientEventId,
      owner_id: userRef.current?.id || "local",
      client_event_id: clientEventId,
      trigger: backendTrigger,
      status: "draft_local",
      alert_status: "queued",
      started_at: occurredAt,
    };
    activeIncidentRef.current = localIncident;
    setActiveIncident(localIncident);

    let localSummary: string | null = null;
    let serverSmsNote: string | null = null;
    const syncDispatchMessage = () => {
      if (resolvedIdsRef.current.has(clientEventId)) return;
      const merged = [serverSmsNote, localSummary].filter(Boolean).join(" ");
      if (merged) setLastSosDispatchMessage(merged);
    };

    // 2. Start local relation alerts (SMS/call) immediately, in parallel with backend create
    const localAlertPromise = triggerAutomaticRelationAlerts({
      latitude: !diagRef.current.simulatedGpsOff ? location?.latitude : undefined,
      longitude: !diagRef.current.simulatedGpsOff ? location?.longitude : undefined,
      incidentId: clientEventId,
      senderName: userDisplayName,
      locationTrail,
      handoffMode: sosHandoffModeRef.current,
    })
      .then((outcome) => {
        localSummary = outcome.summary;
        syncDispatchMessage();
      })
      .catch((err: any) => {
        localSummary = `Alert recorded locally. Dispatch error: ${err?.message || "unknown"}`;
        syncDispatchMessage();
      });

    // 3. Create incident on backend in parallel (8000ms SOS-path timeout)
    const backendCreatePromise = (async () => {
      const savedIncident =
        !diagRef.current.simulatedOffline && !isDemoSession
          ? await createIncidentAPI(payload, SOS_CREATE_TIMEOUT_MS)
          : null;

      // 4. Guard: if user marked safe before create returned, resolve the server incident immediately
      if (resolvedIdsRef.current.has(clientEventId)) {
        if (savedIncident && !isDemoSession) {
          const ok = await resolveIncidentAPI(savedIncident.id);
          if (ok) {
            setLastSosDispatchMessage("Marked safe — incident resolved on server.");
          } else {
            await offlineOutbox.enqueueResolve(savedIncident.id, clientEventId);
            setLastSosDispatchMessage(
              "Marked safe on this device — server resolve queued for retry."
            );
          }
        }
        return;
      }

      if (savedIncident) {
        if (
          activeIncidentRef.current?.client_event_id === clientEventId ||
          activeIncidentRef.current?.id === clientEventId
        ) {
          activeIncidentRef.current = savedIncident;
          setActiveIncident(savedIncident);
        }
        void offlineOutbox.discard(clientEventId);

        if (savedIncident.server_sms && savedIncident.server_sms.sent > 0) {
          serverSmsNote =
            savedIncident.server_sms.mode === "live"
              ? `Server SMS sent to ${savedIncident.server_sms.sent} guardian(s).`
              : `Server SMS mock (${savedIncident.server_sms.provider}) simulated ${savedIncident.server_sms.sent} alert(s).`;
          syncDispatchMessage();
        }
      } else {
        await offlineOutbox.enqueue(payload);
      }
    })().catch((err: any) => {
      if (!resolvedIdsRef.current.has(clientEventId)) {
        void offlineOutbox.enqueue(payload);
        setLastSosDispatchMessage(
          `Alert recorded locally. Dispatch error: ${err?.message || "unknown"}`
        );
      }
    });

    void localAlertPromise.finally(() => {
      setTimeout(() => {
        isSosFiringRef.current = false;
      }, 1200);
    });
    void backendCreatePromise;
  };

  startCountdownRef.current = startCountdown;
  fireSOSAlertRef.current = fireSOSAlert;

  const handleResolveIncident = () => {
    const target = activeIncidentRef.current || activeIncident;
    if (!target) return;

    isSosFiringRef.current = false;
    resolvedIdsRef.current.add(target.id);
    if (target.client_event_id) resolvedIdsRef.current.add(target.client_event_id);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);

    void executeOptimisticIncidentResolve(
      {
        id: target.id,
        clientEventId: target.client_event_id,
        status: target.status,
        isDemoSession,
      },
      {
        stopSirenImmediate,
        applyOptimisticUi: () => {
          activeIncidentRef.current = null;
          setActiveIncident(null);
          setLastSosDispatchMessage("Marked safe — finishing background sync...");
        },
        resolveBackend: (id) => resolveIncidentAPI(id),
        discardLocalDraft: (ceid) => offlineOutbox.discard(ceid),
        enqueueResolveRetry: (id, ceid) =>
          offlineOutbox.enqueueResolve(id, ceid).then(() => undefined),
        onBackgroundComplete: ({ note }) => {
          if (note) setLastSosDispatchMessage(note);
        },
        scheduleAfterInteractions: (fn) => {
          InteractionManager.runAfterInteractions(() => {
            setTimeout(fn, 0);
          });
        },
      }
    );
  };

  const alertableContacts = getAlertableRelationContacts(emergencyContacts);
  const hasConsentedContact = hasConsentedEmergencyContact(
    emergencyContacts,
    acceptedCloudGuardiansCount
  );
  const consentedGuardianCount =
    alertableContacts.length > 0 ? alertableContacts.length : acceptedCloudGuardiansCount;
  const primaryContact = alertableContacts[0];
  const smsIsSilentReady = diag.nativeModuleAvailable && diag.sendSmsGranted;
  const callIsDirectReady = diag.nativeModuleAvailable && diag.callPhoneGranted;
  const tierEval = evaluateAlertTiers({
    isAuthenticated: Boolean(session),
    isDemoSession,
    simulatedOffline,
    pushStatus: diag.pushStatus.status,
    backendCapabilities: diag.backendCapabilities,
    nativeModuleAvailable: diag.nativeModuleAvailable,
    sendSmsGranted: diag.sendSmsGranted,
    callPhoneGranted: diag.callPhoneGranted,
    notificationsEnabled: diag.notificationsEnabled,
    isSideloaded: diag.isSideloaded,
    androidApiLevel: diag.androidApiLevel,
    hasContacts: hasConsentedContact,
  });

  const handleOpenHandsFreeSetup = (initialTab: "setup" | "install_safety" = "setup") => {
    setWizardInitialTab(initialTab);
    setShowHandsFreeWizard(true);
  };

  const sosState: SosControlState = showCountdown
    ? "arming"
    : activeIncident && activeIncident.status !== "resolved"
    ? activeIncident.status === "acknowledged" ||
      activeIncident.alert_status === "guardian_acknowledged"
      ? "acknowledged"
      : "broadcast"
    : "idle";

  const activeOutboxItem = activeIncident
    ? outboxItems.find((o) => o.id === activeIncident.client_event_id && o.kind !== "resolve_incident")
    : outboxItems.find((o) => o.kind !== "resolve_incident");

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.contentContainer}
      scrollEnabled={!mapInteracting}
    >
      {/* Header */}
      <View style={styles.headerRow}>
        <View style={styles.brandRow}>
          <Ionicons name="shield-checkmark" size={26} color={Colors.primary} />
          <View>
            <Text style={styles.brandTitle}>Citizen Safety</Text>
            <Text style={styles.greetingSub}>Hello, {userDisplayName}</Text>
          </View>
        </View>
        <TouchableOpacity
          onPress={() => {
            Alert.alert("Sign out", "Are you sure you want to sign out?", [
              { text: "Cancel", style: "cancel" },
              { text: "Sign out", style: "destructive", onPress: () => void signOut() },
            ]);
          }}
          style={styles.iconHeaderBtn}
          accessibilityRole="button"
          accessibilityLabel="Sign out"
        >
          <Ionicons name="log-out-outline" size={20} color={Colors.textPrimary} />
        </TouchableOpacity>
      </View>

      {isDemoSession ? (
        <View style={styles.degradedCard}>
          <Ionicons name="flask-outline" size={18} color={Colors.warning} />
          <Text style={styles.degradedText}>
            Demo session (local only). Cloud invites, backend sync, and FCM push are disabled.
          </Text>
        </View>
      ) : null}

      {/* Honest Readiness Chips (never claims guaranteed safety) */}
      <View style={styles.readinessGrid}>
        <StatusChip
          icon={location && gpsAllowed ? "locate" : "locate-outline"}
          label={location && gpsAllowed ? "GPS ready" : "GPS pending"}
          tone={location && gpsAllowed ? "ok" : "warn"}
        />
        <StatusChip
          icon={simulatedOffline ? "cloud-offline-outline" : "wifi-outline"}
          label={simulatedOffline ? "Offline" : "Online"}
          tone={simulatedOffline ? "warn" : "ok"}
        />
        <StatusChip
          icon="people-outline"
          label={
            alertableContacts.length === 0 && acceptedCloudGuardiansCount > 0
              ? `${acceptedCloudGuardiansCount} linked guardian${acceptedCloudGuardiansCount === 1 ? "" : "s"}`
              : `${consentedGuardianCount} guardian${consentedGuardianCount === 1 ? "" : "s"}`
          }
          tone={hasConsentedContact ? "ok" : "warn"}
        />
        <StatusChip
          icon={smsIsSilentReady ? "flash-outline" : "chatbubble-ellipses-outline"}
          label={
            smsIsSilentReady
              ? "Silent SMS on"
              : tierEval.canReceivePushOrServerAlerts
              ? "Cloud + Composer"
              : "Composer + 112"
          }
          tone="ok"
        />
      </View>

      {/* Calm tiered-alert delivery summary (zero blocking permissions needed) */}
      <View style={styles.tierSummaryCard}>
        <TouchableOpacity
          onPress={() => setShowTierDetails((v) => !v)}
          style={styles.tierSummaryHeader}
          accessibilityRole="button"
          accessibilityLabel={`Active alert tiers: ${tierEval.statusSummaryLine}. Tap to ${showTierDetails ? "hide" : "view"} details`}
        >
          <View style={styles.tierSummaryLeft}>
            <Ionicons name="layers-outline" size={18} color={Colors.primary} />
            <View style={{ flex: 1 }}>
              <Text style={styles.tierSummaryTitle}>Active alert channels</Text>
              <Text style={styles.tierSummaryLine}>{tierEval.statusSummaryLine}</Text>
            </View>
          </View>
          <Ionicons
            name={showTierDetails ? "chevron-up" : "chevron-down"}
            size={18}
            color={Colors.textSecondary}
          />
        </TouchableOpacity>
        {showTierDetails ? (
          <View style={styles.tierList}>
            {tierEval.tiers.map((tier) => (
              <View key={tier.id} style={styles.tierRow}>
                <View style={styles.tierRowTop}>
                  <Text style={styles.tierRowName}>
                    {tier.tierLabel}: {tier.title}
                  </Text>
                  <Text
                    style={[
                      styles.tierBadge,
                      tier.state === "active"
                        ? styles.tierBadgeActive
                        : tier.state === "ready"
                        ? styles.tierBadgeReady
                        : styles.tierBadgeMuted,
                    ]}
                  >
                    {tier.badgeText}
                  </Text>
                </View>
                <Text style={styles.tierRowDetail}>{tier.detail}</Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>

      {/* Calm, dismissible optional hands-free setup card (never blocks SOS) */}
      {tierEval.needsHandsFreeSetup && !diag.handsFreeBannerDismissed ? (
        <View style={styles.handsFreeInfoCard}>
          <Ionicons name="flash-outline" size={20} color={Colors.primary} />
          <View style={{ flex: 1 }}>
            <Text style={styles.handsFreeTitle}>Optional: Enable hands-free SMS & calling</Text>
            <Text style={styles.handsFreeSub}>
              SOS already works via cloud push, offline SMS composer, and 112 dialer. Turn on hands-free mode if you want background SMS with zero extra taps.
            </Text>
            <View style={styles.degradedBtns}>
              <TouchableOpacity
                onPress={() => handleOpenHandsFreeSetup("setup")}
                style={styles.infoBtnPrimary}
                accessibilityRole="button"
                accessibilityLabel="Enable hands-free alerts"
              >
                <Text style={styles.infoBtnPrimaryText}>Enable hands-free</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => sosDiagnostics.update({ handsFreeBannerDismissed: true }, true)}
                style={styles.degradedBtnSecondary}
                accessibilityRole="button"
                accessibilityLabel="Dismiss optional hands-free card"
              >
                <Text style={styles.degradedBtnSecondaryText}>Not now</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      ) : null}

      {/* Non-blocking guidance if Android blocked incoming notifications */}
      {!diag.notificationsEnabled ? (
        <View style={styles.handsFreeInfoCard}>
          <Ionicons name="notifications-off-outline" size={20} color={Colors.warning} />
          <View style={{ flex: 1 }}>
            <Text style={styles.handsFreeTitle}>Incoming SOS alerts may be muted</Text>
            <Text style={styles.handsFreeSub}>
              Android blocked notifications for this install. Allow Restricted Settings or Notifications so guardian alerts ring.
            </Text>
            <View style={styles.degradedBtns}>
              <TouchableOpacity
                onPress={() => handleOpenHandsFreeSetup("setup")}
                style={styles.infoBtnPrimary}
                accessibilityRole="button"
                accessibilityLabel="Fix notification permission"
              >
                <Text style={styles.infoBtnPrimaryText}>Fix notifications</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      ) : null}

      {/* Midnight Shield SOS Centerpiece */}
      <MidnightSOSControl
        sosState={sosState}
        stateTimestamp={activeIncident?.started_at}
        stateDetail={lastSosDispatchMessage || undefined}
        blockedReason={
          !hasConsentedContact && sosState === "idle"
            ? "Add at least one consented emergency contact before arming SOS (Call 112 below always works)."
            : undefined
        }
        onAddContactPress={() => router.push("/guardians" as any)}
        isDemoSession={isDemoSession}
        onUseDemoContactPress={() => {
          void emergencyContactsService.loadDemoPlaceholderContact();
        }}
        onArmCountdown={(src) => startCountdown(src)}
        onResolve={() => void handleResolveIncident()}
      />

      {/* Explicit Active Emergency Delivery Timeline + Behavior-Labeled Controls */}
      {activeIncident && activeIncident.status !== "resolved" ? (
        <View style={styles.activeSection}>
          <AlertStatusTimeline
            status={activeIncident.status}
            alertStatus={activeIncident.alert_status}
            queuedAt={activeOutboxItem?.queued_at || activeIncident.started_at}
            serverAcceptedAt={
              activeIncident.status !== "draft_local" ? activeIncident.started_at : undefined
            }
            acknowledgedBy={activeIncident.acknowledgements?.[0]?.guardian_name}
            acknowledgedAt={activeIncident.acknowledgements?.[0]?.acknowledged_at}
            retryCount={activeOutboxItem?.retry_count}
            nextRetryAt={activeOutboxItem?.next_retry_at}
            lastError={activeOutboxItem?.last_error}
          />

          <View style={styles.activeActionsRow}>
            <TouchableOpacity
              onPress={async () => {
                if (alertableContacts.length === 0) {
                  Alert.alert("No guardian phone", "Add a contact phone number in the Guardians tab.");
                  return;
                }
                const msg = buildSOSBroadcastMessage({
                  latitude: location?.latitude,
                  longitude: location?.longitude,
                  incidentId: activeIncident.id,
                  isSosActive: true,
                  senderName: userDisplayName,
                  locationTrail,
                });
                const res = await sendSMSToPhones(
                  alertableContacts.map((c) => c.phone),
                  msg
                );
                setLastSosDispatchMessage(res.summary);
              }}
              style={styles.activeActionBtn}
              accessibilityRole="button"
              accessibilityLabel={
                smsIsSilentReady
                  ? `Send silent SMS to ${alertableContacts.length} guardians`
                  : `Open SMS composer for ${alertableContacts.length} guardians`
              }
            >
              <Ionicons name="chatbox-outline" size={18} color={Colors.textOnPrimary} />
              <Text style={styles.activeActionPrimaryText}>
                {smsIsSilentReady
                  ? `Send SMS now (${alertableContacts.length})`
                  : `Open SMS composer (${alertableContacts.length})`}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={async () => {
                if (!primaryContact) {
                  Alert.alert("No guardian phone", "Add a contact in the Guardians tab.");
                  return;
                }
                const res = await callPhoneNumber(primaryContact.phone);
                setLastSosDispatchMessage(res.summary);
              }}
              style={styles.activeActionSecondaryBtn}
              accessibilityRole="button"
              accessibilityLabel={
                callIsDirectReady
                  ? `Call ${primaryContact?.name || "guardian"} directly`
                  : `Open dialer for ${primaryContact?.name || "guardian"}`
              }
            >
              <Ionicons name="call-outline" size={18} color={Colors.textPrimary} />
              <Text style={styles.activeActionSecondaryText}>
                {callIsDirectReady
                  ? `Call ${primaryContact?.name?.split(" ")[0] || "guardian"}`
                  : `Open dialer`}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}

      {/* Hands-Free Mode Control (user-facing, not dev simulator) */}
      <View style={styles.modeCard}>
        <View style={styles.modeTextWrap}>
          <Text style={styles.modeTitle}>Automatic SOS alert mode</Text>
          <Text style={styles.modeSub}>
            {sosHandoffMode === "auto_silent"
              ? "Sends silent SMS and places direct call on SOS."
              : sosHandoffMode === "silent_sms"
              ? "Sends silent SMS only and stays inside the app."
              : sosHandoffMode === "call"
              ? "Opens dialer on SOS (requires tap to call)."
              : sosHandoffMode === "sms"
              ? "Opens SMS composer on SOS (requires tap to send)."
              : "Cloud push & server alerts active (no device SMS permission required)."}
          </Text>
          <TouchableOpacity
            onPress={() => handleOpenHandsFreeSetup("setup")}
            style={styles.modeGuideLink}
            accessibilityRole="button"
            accessibilityLabel="Open hands-free and install safety guide"
          >
            <Text style={styles.modeGuideLinkText}>
              {smsIsSilentReady ? "Hands-free & install guide" : "Configure hands-free SMS guide"}
            </Text>
          </TouchableOpacity>
        </View>
        <TouchableOpacity
          onPress={async () => {
            const order: SosHandoffMode[] = smsIsSilentReady
              ? callIsDirectReady
                ? ["auto_silent", "silent_sms", "none"]
                : ["silent_sms", "sms", "none"]
              : ["none", "sms", "call"];
            const currentIdx = order.indexOf(sosHandoffMode);
            const next = order[(currentIdx + 1) % order.length];
            await setSosHandoffMode(next);
          }}
          style={styles.modePill}
          accessibilityRole="button"
          accessibilityLabel="Change automatic SOS alert mode"
        >
          <Text style={styles.modePillText}>
            {sosHandoffMode === "auto_silent"
              ? "SMS + Call"
              : sosHandoffMode === "silent_sms"
              ? "Silent SMS"
              : sosHandoffMode === "call"
              ? "Dialer"
              : sosHandoffMode === "sms"
              ? "Composer"
              : "Push only"}
          </Text>
        </TouchableOpacity>
      </View>

      {/* Quick Action Grid (2x2) */}
      <View style={styles.quickGrid}>
        <QuickTile
          icon="navigate-outline"
          title="Safe journey"
          subtitle="ETA and route check"
          onPress={() => router.push("/journey" as any)}
        />
        <QuickTile
          icon="phone-portrait-outline"
          title="Shake alert"
          subtitle="3-axis trigger settings"
          onPress={() => router.push("/triggers" as any)}
        />
        <QuickTile
          icon="mic-outline"
          title="Voice trigger"
          subtitle="Phrase confirm flow"
          onPress={() => router.push("/triggers" as any)}
        />
        <QuickTile
          icon="document-text-outline"
          title="Guardian log"
          subtitle="Delivery and ack trail"
          onPress={() => router.push("/incident" as any)}
        />
      </View>

      {/* Live Map & Area Label (raw coordinates omitted on Home for privacy) */}
      <View style={styles.sectionBlock}>
        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionTitle}>Live map and trace</Text>
          <TouchableOpacity
            onPress={() => router.push("/offline-maps" as any)}
            style={styles.offlineLinkBtn}
            accessibilityRole="button"
            accessibilityLabel="Open offline maps manager"
          >
            <Ionicons name="cloud-download-outline" size={16} color={Colors.primary} />
            <Text style={styles.offlineLinkText}>Cache maps</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.liveShareRow}>
          <View style={{ flex: 1, paddingRight: Spacing.md }}>
            <Text style={styles.liveShareTitle}>Share live location with guardians</Text>
            <Text style={styles.liveShareSub}>
              {activeIncident && activeIncident.status !== "resolved"
                ? "Emergency sharing active"
                : shareLocationEnabled
                ? lastLiveSyncedAt
                  ? `Synced at ${new Date(lastLiveSyncedAt).toLocaleTimeString()}`
                  : "Sharing enabled"
                : hasPendingLiveFix
                ? "Latest fix queued until online"
                : "Off until SOS or enabled"}
            </Text>
          </View>
          <Switch
            value={shareLocationEnabled}
            onValueChange={(v) => void handleToggleLiveShare(v)}
            trackColor={{ false: Colors.border, true: Colors.primary }}
            thumbColor={Colors.textPrimary}
            accessibilityLabel="Share live location with guardians"
          />
        </View>

        <View style={styles.localityRow}>
          <Ionicons name="location-outline" size={16} color={Colors.primary} />
          <Text style={styles.localityText}>
            {localityLabel}
            {location && gpsAllowed ? ` (±${Math.round(location.accuracy || 12)}m)` : ""}
          </Text>
        </View>

        <SafetyMap
          latitude={gpsAllowed ? location?.latitude : null}
          longitude={gpsAllowed ? location?.longitude : null}
          accuracy={location?.accuracy || 12}
          locationTrail={locationTrail}
          safetyZones={safetyZones}
          isSosActive={Boolean(activeIncident && activeIncident.status !== "resolved")}
          isOfflineSimulated={simulatedOffline}
          height={310}
          onOpenMapManager={() => router.push("/offline-maps" as any)}
          onSendLocation={() => setShowLiveShareModal(true)}
          onInteractionChange={setMapInteracting}
        />

        <View style={styles.mapActionsRow}>
          <TouchableOpacity
            onPress={() => setShowEvidenceModal(true)}
            style={styles.mapActionBtn}
            accessibilityRole="button"
            accessibilityLabel="Open camera viewfinder preview"
          >
            <Ionicons name="videocam-outline" size={18} color={Colors.textPrimary} />
            <Text style={styles.mapActionText}>Camera</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setShowLiveShareModal(true)}
            style={styles.mapActionBtn}
            accessibilityRole="button"
            accessibilityLabel="Share location"
          >
            <Ionicons name="share-outline" size={18} color={Colors.primary} />
            <Text style={styles.mapActionText}>Send location</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setShowHazardModal(true)}
            style={styles.mapActionBtn}
            accessibilityRole="button"
            accessibilityLabel="Pin safety observation on map"
          >
            <Ionicons name="pin-outline" size={18} color={Colors.warning} />
            <Text style={styles.mapActionText}>Pin zone</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Subtle version footer — tap About/install guide, long-press opens hidden Diagnostics */}
      <TouchableOpacity
        onPress={() => handleOpenHandsFreeSetup("install_safety")}
        onLongPress={() => setShowDiagnostics(true)}
        delayLongPress={600}
        style={styles.versionFooter}
        accessibilityRole="button"
        accessibilityLabel={`Citizen Safety version ${APP_VERSION}. Tap for install safety guide or long press for diagnostics`}
      >
        <Text style={styles.versionText}>
          Citizen Safety v{APP_VERSION} (runtime {APP_RUNTIME_VERSION}) • Install & safety guide
        </Text>
      </TouchableOpacity>

      {/* 3-second cancel countdown modal */}
      <Modal visible={showCountdown} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Ionicons name="warning" size={36} color={Colors.emergency} />
            <Text style={styles.modalTitle}>SOS armed</Text>
            <Text style={styles.modalSub}>
              Sending emergency alert to your guardians in:
            </Text>
            <View style={styles.countdownBadge}>
              <Text style={styles.countdownNum}>{countdownSeconds}</Text>
              <Text style={styles.countdownUnit}>sec</Text>
            </View>
            <View style={styles.modalActions}>
              <TouchableOpacity
                onPress={cancelCountdownModal}
                style={styles.modalCancelBtn}
                accessibilityRole="button"
                accessibilityLabel="Cancel SOS alert"
              >
                <Text style={styles.modalCancelText}>Cancel alert</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  cancelCountdownModal();
                  void fireSOSAlertRef.current("manual");
                }}
                style={styles.modalSendBtn}
                accessibilityRole="button"
                accessibilityLabel="Send SOS alert immediately"
              >
                <Text style={styles.modalSendText}>Send now</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <EvidenceRecorderModal
        visible={showEvidenceModal}
        onClose={() => setShowEvidenceModal(false)}
        incidentId={activeIncident?.id}
        latitude={gpsAllowed ? location?.latitude : null}
        longitude={gpsAllowed ? location?.longitude : null}
      />

      <LiveShareModal
        visible={showLiveShareModal}
        onClose={() => setShowLiveShareModal(false)}
        latitude={gpsAllowed ? location?.latitude : null}
        longitude={gpsAllowed ? location?.longitude : null}
        incidentId={activeIncident?.id}
        isSosActive={Boolean(activeIncident && activeIncident.status !== "resolved")}
        locationTrail={locationTrail}
      />

      <ReportHazardModal
        visible={showHazardModal}
        onClose={() => setShowHazardModal(false)}
        latitude={gpsAllowed ? location?.latitude : null}
        longitude={gpsAllowed ? location?.longitude : null}
        onHazardReported={(newHazard) => setSafetyZones((prev) => [newHazard, ...prev])}
      />

      <DiagnosticsModal
        visible={showDiagnostics}
        onClose={() => setShowDiagnostics(false)}
      />

      <HandsFreeWizardModal
        visible={showHandsFreeWizard}
        onClose={() => setShowHandsFreeWizard(false)}
        initialTab={wizardInitialTab}
      />
    </ScrollView>
  );
}

const StatusChip: React.FC<{
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  tone: "ok" | "warn";
}> = ({ icon, label, tone }) => (
  <View style={[styles.chip, tone === "ok" ? styles.chipOk : styles.chipWarn]}>
    <Ionicons name={icon} size={14} color={tone === "ok" ? Colors.primary : Colors.warning} />
    <Text style={[styles.chipText, tone === "ok" ? styles.chipTextOk : styles.chipTextWarn]}>
      {label}
    </Text>
  </View>
);

const QuickTile: React.FC<{
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  subtitle: string;
  onPress: () => void;
}> = ({ icon, title, subtitle, onPress }) => (
  <TouchableOpacity
    onPress={onPress}
    style={styles.quickCard}
    activeOpacity={0.8}
    accessibilityRole="button"
    accessibilityLabel={`${title}. ${subtitle}`}
  >
    <Ionicons name={icon} size={22} color={Colors.primary} />
    <Text style={styles.quickTitle}>{title}</Text>
    <Text style={styles.quickSub}>{subtitle}</Text>
  </TouchableOpacity>
);

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  contentContainer: {
    paddingHorizontal: Spacing.lg,
    paddingTop: 52,
    paddingBottom: Spacing.xxl,
    gap: Spacing.lg,
  },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  brandRow: { flexDirection: "row", alignItems: "center", gap: Spacing.md },
  brandTitle: {
    color: Colors.textPrimary,
    fontSize: 18,
    fontWeight: "800",
    fontFamily: FontFamily.heading,
  },
  greetingSub: { color: Colors.textSecondary, fontSize: 13, fontFamily: FontFamily.body },
  iconHeaderBtn: {
    width: TouchTarget.min,
    height: TouchTarget.min,
    borderRadius: Radii.control,
    backgroundColor: Colors.surfaceMuted,
    borderWidth: 1,
    borderColor: Colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
  readinessGrid: { flexDirection: "row", flexWrap: "wrap", gap: Spacing.sm },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.xs,
    paddingHorizontal: Spacing.md,
    paddingVertical: 6,
    borderRadius: Radii.pill,
    borderWidth: 1,
  },
  chipOk: { backgroundColor: Colors.primarySoft, borderColor: Colors.primaryBorder },
  chipWarn: { backgroundColor: Colors.warningSoft, borderColor: Colors.warningBorder },
  chipText: { fontSize: 12, fontWeight: "700" },
  chipTextOk: { color: Colors.primary },
  chipTextWarn: { color: Colors.warning },
  degradedCard: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: Spacing.sm,
    backgroundColor: Colors.warningSoft,
    borderWidth: 1,
    borderColor: Colors.warningBorder,
    borderRadius: Radii.card,
    padding: Spacing.md,
  },
  degradedTitle: { color: Colors.textPrimary, fontSize: 13, fontWeight: "700" },
  degradedText: { color: Colors.textPrimary, fontSize: 12, flex: 1, lineHeight: 17 },
  degradedSub: { color: Colors.textSecondary, fontSize: 12, marginTop: 2 },
  degradedBtns: { flexDirection: "row", gap: Spacing.sm, marginTop: Spacing.sm },
  degradedBtnPrimary: {
    minHeight: TouchTarget.min,
    paddingHorizontal: Spacing.md,
    borderRadius: Radii.control,
    backgroundColor: Colors.warning,
    justifyContent: "center",
  },
  degradedBtnPrimaryText: { color: Colors.background, fontSize: 12, fontWeight: "800" },
  tierSummaryCard: {
    backgroundColor: Colors.surfaceMuted,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: Radii.card,
    padding: Spacing.md,
    gap: Spacing.sm,
  },
  tierSummaryHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: TouchTarget.min,
    gap: Spacing.sm,
  },
  tierSummaryLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.sm,
    flex: 1,
  },
  tierSummaryTitle: {
    color: Colors.textSecondary,
    fontSize: 11,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  tierSummaryLine: { color: Colors.textPrimary, fontSize: 13, fontWeight: "700", marginTop: 2 },
  tierList: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: Colors.border,
    paddingTop: Spacing.sm,
    gap: Spacing.sm,
  },
  tierRow: { gap: 2 },
  tierRowTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: Spacing.sm },
  tierRowName: { color: Colors.textPrimary, fontSize: 12, fontWeight: "700", flex: 1 },
  tierRowDetail: { color: Colors.textSecondary, fontSize: 11, lineHeight: 16 },
  tierBadge: {
    fontSize: 11,
    fontWeight: "700",
    paddingHorizontal: Spacing.sm,
    paddingVertical: 2,
    borderRadius: Radii.pill,
    overflow: "hidden",
  },
  tierBadgeActive: { backgroundColor: Colors.primarySoft, color: Colors.primary },
  tierBadgeReady: { backgroundColor: Colors.surface, color: Colors.textPrimary },
  tierBadgeMuted: { backgroundColor: Colors.backgroundDeep, color: Colors.textSecondary },
  handsFreeInfoCard: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: Spacing.sm,
    backgroundColor: Colors.primarySoft,
    borderWidth: 1,
    borderColor: Colors.primaryBorder,
    borderRadius: Radii.card,
    padding: Spacing.md,
  },
  handsFreeTitle: { color: Colors.textPrimary, fontSize: 13, fontWeight: "700" },
  handsFreeSub: { color: Colors.textSecondary, fontSize: 12, marginTop: 2, lineHeight: 17 },
  infoBtnPrimary: {
    minHeight: TouchTarget.min,
    paddingHorizontal: Spacing.md,
    borderRadius: Radii.control,
    backgroundColor: Colors.primary,
    justifyContent: "center",
  },
  infoBtnPrimaryText: { color: Colors.textOnPrimary, fontSize: 12, fontWeight: "800" },
  degradedBtnSecondary: {
    minHeight: TouchTarget.min,
    paddingHorizontal: Spacing.md,
    borderRadius: Radii.control,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    justifyContent: "center",
  },
  degradedBtnSecondaryText: { color: Colors.textPrimary, fontSize: 12, fontWeight: "700" },
  activeSection: { gap: Spacing.md },
  activeActionsRow: { flexDirection: "row", gap: Spacing.sm },
  activeActionBtn: {
    flex: 1.3,
    minHeight: TouchTarget.large,
    borderRadius: Radii.control,
    backgroundColor: Colors.primary,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: Spacing.xs,
    paddingHorizontal: Spacing.sm,
  },
  activeActionPrimaryText: { color: Colors.textOnPrimary, fontSize: 13, fontWeight: "800" },
  activeActionSecondaryBtn: {
    flex: 1,
    minHeight: TouchTarget.large,
    borderRadius: Radii.control,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: Spacing.xs,
    paddingHorizontal: Spacing.sm,
  },
  activeActionSecondaryText: { color: Colors.textPrimary, fontSize: 13, fontWeight: "700" },
  modeCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: Spacing.md,
    backgroundColor: Colors.surfaceMuted,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: Radii.card,
    padding: Spacing.md,
  },
  modeTextWrap: { flex: 1 },
  modeTitle: { color: Colors.textPrimary, fontSize: 14, fontWeight: "700" },
  modeSub: { color: Colors.textSecondary, fontSize: 12, marginTop: 2 },
  modeGuideLink: { marginTop: Spacing.xs, paddingVertical: 6 },
  modeGuideLinkText: { color: Colors.primary, fontSize: 12, fontWeight: "700" },
  modePill: {
    minHeight: TouchTarget.min,
    paddingHorizontal: Spacing.md,
    borderRadius: Radii.control,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.primaryBorder,
    justifyContent: "center",
  },
  modePillText: { color: Colors.primary, fontSize: 12, fontWeight: "700" },
  quickGrid: { flexDirection: "row", flexWrap: "wrap", gap: Spacing.sm },
  quickCard: {
    width: "48.6%",
    minHeight: 88,
    backgroundColor: Colors.surfaceMuted,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: Radii.card,
    padding: Spacing.md,
    justifyContent: "center",
    gap: Spacing.xs,
  },
  quickTitle: {
    color: Colors.textPrimary,
    fontSize: 14,
    fontWeight: "700",
    fontFamily: FontFamily.heading,
  },
  quickSub: { color: Colors.textSecondary, fontSize: 12 },
  sectionBlock: { gap: Spacing.sm },
  sectionHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  sectionTitle: {
    color: Colors.textPrimary,
    fontSize: 17,
    fontWeight: "700",
    fontFamily: FontFamily.heading,
  },
  offlineLinkBtn: {
    minHeight: TouchTarget.min,
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.xs,
    paddingHorizontal: Spacing.md,
    borderRadius: Radii.control,
    backgroundColor: Colors.surfaceMuted,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  offlineLinkText: { color: Colors.primary, fontSize: 12, fontWeight: "700" },
  liveShareRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: Colors.surfaceMuted,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: Radii.card,
    padding: Spacing.md,
  },
  liveShareTitle: { color: Colors.textPrimary, fontSize: 14, fontWeight: "700" },
  liveShareSub: { color: Colors.textSecondary, fontSize: 12, marginTop: 2 },
  localityRow: { flexDirection: "row", alignItems: "center", gap: Spacing.xs },
  localityText: { color: Colors.textSecondary, fontSize: 13, fontWeight: "600" },
  mapActionsRow: { flexDirection: "row", gap: Spacing.sm },
  mapActionBtn: {
    flex: 1,
    minHeight: TouchTarget.min,
    backgroundColor: Colors.surfaceMuted,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: Radii.control,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: Spacing.xs,
    paddingHorizontal: Spacing.sm,
  },
  mapActionText: { color: Colors.textPrimary, fontSize: 12, fontWeight: "700" },
  versionFooter: {
    minHeight: TouchTarget.min,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: Spacing.sm,
  },
  versionText: { color: Colors.textSecondary, fontSize: 12 },
  modalOverlay: {
    flex: 1,
    backgroundColor: Colors.overlay,
    alignItems: "center",
    justifyContent: "center",
    padding: Spacing.lg,
  },
  modalCard: {
    width: "100%",
    maxWidth: 360,
    backgroundColor: Colors.surfaceMuted,
    borderRadius: Radii.modal,
    borderWidth: 2,
    borderColor: Colors.emergencyBorder,
    padding: Spacing.xl,
    alignItems: "center",
    gap: Spacing.md,
  },
  modalTitle: {
    color: Colors.textPrimary,
    fontSize: 22,
    fontWeight: "800",
    fontFamily: FontFamily.heading,
  },
  modalSub: { color: Colors.textSecondary, fontSize: 14, textAlign: "center" },
  countdownBadge: {
    width: 100,
    height: 100,
    borderRadius: 50,
    backgroundColor: Colors.emergencySoft,
    borderWidth: 3,
    borderColor: Colors.emergency,
    alignItems: "center",
    justifyContent: "center",
  },
  countdownNum: { color: Colors.textPrimary, fontSize: 40, fontWeight: "900" },
  countdownUnit: { color: Colors.emergency, fontSize: 12, fontWeight: "700" },
  modalActions: { flexDirection: "row", gap: Spacing.sm, width: "100%" },
  modalCancelBtn: {
    flex: 1,
    minHeight: TouchTarget.large,
    borderRadius: Radii.control,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
  modalCancelText: { color: Colors.textPrimary, fontSize: 14, fontWeight: "700" },
  modalSendBtn: {
    flex: 1,
    minHeight: TouchTarget.large,
    borderRadius: Radii.control,
    backgroundColor: Colors.emergency,
    alignItems: "center",
    justifyContent: "center",
  },
  modalSendText: { color: Colors.textOnEmergency, fontSize: 14, fontWeight: "800" },
});
