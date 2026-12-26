import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  Linking,
  Modal,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { Audio } from "expo-av";
import * as Location from "expo-location";
import { Ionicons } from "@expo/vector-icons";
import { generateSecureUUID } from "../../src/utils/uuid";
import {
  VoiceSensitivity,
  VoiceState,
  voiceTriggerEngine,
} from "../../src/services/voice-trigger";
import {
  AccelerometerSample,
  ShakeSensitivity,
  shakeDetector,
} from "../../src/services/shake-detector";
import { createIncidentAPI, fetchGuardiansAPI } from "../../src/services/api";
import { offlineOutbox } from "../../src/services/offline-outbox";
import {
  EmergencyContact,
  emergencyContactsService,
  getSosHandoffMode,
  hasConsentedEmergencyContact,
  triggerAutomaticRelationAlerts,
} from "../../src/services/emergency-contacts";
import { useAuth } from "../../src/context/AuthContext";
import { Colors, FontFamily, Radii, Spacing, TouchTarget } from "../../src/theme/tokens";

const VOICE_CONFIRM_SECONDS = 5;

const HELPLINES = [
  { number: "112", label: "Emergency", icon: "call-outline" as const },
  { number: "1091", label: "Women", icon: "shield-outline" as const },
  { number: "1930", label: "Cyber", icon: "lock-closed-outline" as const },
  { number: "1098", label: "Child", icon: "people-outline" as const },
];

export default function TriggersScreen() {
  const router = useRouter();
  const { session, isDemoSession } = useAuth();
  const [contacts, setContacts] = useState<EmergencyContact[]>([]);
  const [acceptedCloudCount, setAcceptedCloudCount] = useState(0);
  const acceptedCloudCountRef = useRef(0);
  const [shakeEnabled, setShakeEnabled] = useState(() => shakeDetector.isEnabled());
  const [shakeSensitivity, setShakeSensitivity] = useState<ShakeSensitivity>(() =>
    shakeDetector.getSensitivity()
  );
  const [accelSample, setAccelSample] = useState<AccelerometerSample | null>(null);
  const [sensorBanner, setSensorBanner] = useState<string | null>(null);

  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [voiceSensitivity, setVoiceSensitivity] = useState<VoiceSensitivity>("normal");
  const [voiceState, setVoiceState] = useState<VoiceState>("idle");
  const [liveTranscript, setLiveTranscript] = useState<string>("");
  const [audioLevel, setAudioLevel] = useState<number>(0);

  // Voice confirmation window prevents bare false-positive shouts from immediately firing SOS
  const [pendingVoiceConfirm, setPendingVoiceConfirm] = useState<{
    phrase: string;
    secondsLeft: number;
  } | null>(null);
  const confirmTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const [sirenPlaying, setSirenPlaying] = useState(false);
  const soundRef = useRef<Audio.Sound | null>(null);
  const sirenDesiredRef = useRef(false);
  const isFiringRef = useRef(false);

  useEffect(() => {
    void shakeDetector.setEnabled(shakeEnabled);
  }, [shakeEnabled]);

  useEffect(() => {
    shakeDetector.setSensitivity(shakeSensitivity);
  }, [shakeSensitivity]);

  useEffect(() => {
    const unsubContacts = emergencyContactsService.subscribe(setContacts);
    const unsub = shakeDetector.subscribeSamples(setAccelSample);
    return () => {
      unsubContacts();
      unsub();
      if (confirmTimerRef.current) clearInterval(confirmTimerRef.current);
      void voiceTriggerEngine.stopListening();
      if (soundRef.current) {
        void soundRef.current.unloadAsync();
      }
    };
  }, []);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      if (!session?.access_token || isDemoSession) {
        setAcceptedCloudCount(0);
        acceptedCloudCountRef.current = 0;
        return () => {
          active = false;
        };
      }
      void fetchGuardiansAPI().then((rows) => {
        if (!active) return;
        const count = Array.isArray(rows)
          ? rows.filter((r: any) => !r?.revoked_at && (!r?.status || r.status === "accepted")).length
          : 0;
        setAcceptedCloudCount(count);
        acceptedCloudCountRef.current = count;
      });
      return () => {
        active = false;
      };
    }, [session?.access_token, isDemoSession])
  );

  const hasConsentedContact = hasConsentedEmergencyContact(contacts, acceptedCloudCount);

  const cancelVoiceConfirm = () => {
    if (confirmTimerRef.current) {
      clearInterval(confirmTimerRef.current);
      confirmTimerRef.current = null;
    }
    setPendingVoiceConfirm(null);
    setSensorBanner("Voice alert cancelled — no SOS was sent.");
  };

  const openVoiceConfirmWindow = async (phrase: string) => {
    const latestContacts = await emergencyContactsService.getContacts();
    if (!hasConsentedEmergencyContact(latestContacts, acceptedCloudCountRef.current)) {
      setSensorBanner("Blocked: add an emergency contact first in Guardians before using SOS triggers.");
      Alert.alert(
        "Add an emergency contact first",
        "Voice and Shake SOS triggers are blocked until you add at least one consented guardian contact.",
        [
          { text: "Cancel", style: "cancel" },
          { text: "Add contact", onPress: () => router.push("/guardians" as any) },
        ]
      );
      return;
    }
    if (confirmTimerRef.current) clearInterval(confirmTimerRef.current);
    setPendingVoiceConfirm({ phrase, secondsLeft: VOICE_CONFIRM_SECONDS });
    confirmTimerRef.current = setInterval(() => {
      setPendingVoiceConfirm((prev) => {
        if (!prev) return null;
        if (prev.secondsLeft <= 1) {
          if (confirmTimerRef.current) clearInterval(confirmTimerRef.current);
          confirmTimerRef.current = null;
          void dispatchSensorSOS("voice_keyword", prev.phrase);
          return null;
        }
        return { ...prev, secondsLeft: prev.secondsLeft - 1 };
      });
    }, 1000);
  };

  const handleVoiceToggle = async (value: boolean) => {
    setVoiceEnabled(value);
    if (value) {
      const ok = await voiceTriggerEngine.startListening({
        sensitivity: voiceSensitivity,
        onStateChange: (state, transcript, level) => {
          setVoiceState(state);
          if (transcript !== undefined) setLiveTranscript(transcript);
          if (typeof level === "number") setAudioLevel(level);
        },
        onKeywordDetected: (phrase) => {
          setVoiceEnabled(false);
          void openVoiceConfirmWindow(phrase);
        },
      });
      if (!ok) setVoiceEnabled(false);
    } else {
      await voiceTriggerEngine.stopListening();
      setVoiceState("idle");
      setLiveTranscript("");
      setAudioLevel(0);
    }
  };

  const dispatchSensorSOS = async (trigger: "voice_keyword" | "shake", phrase: string) => {
    if (isFiringRef.current) return;
    const latestContacts = await emergencyContactsService.getContacts();
    if (!hasConsentedEmergencyContact(latestContacts, acceptedCloudCountRef.current)) {
      setSensorBanner("Blocked: add an emergency contact first in Guardians before sending SOS.");
      return;
    }
    isFiringRef.current = true;
    try {
      const clientEventId = generateSecureUUID();
      let coords: { latitude: number; longitude: number; accuracy?: number | null } | undefined;
      try {
        const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        coords = pos.coords;
      } catch {
        // Proceed without fabricating coordinates when GPS unavailable
      }

      const payload = {
        client_event_id: clientEventId,
        trigger,
        occurred_at: new Date().toISOString(),
        location: coords
          ? {
              latitude: coords.latitude,
              longitude: coords.longitude,
              accuracy_m: coords.accuracy || 10,
              captured_at: new Date().toISOString(),
            }
          : undefined,
        share_location: true,
      };

      const res = await createIncidentAPI(payload);
      if (!res) {
        await offlineOutbox.enqueue(payload);
      }

      const handoffMode = await getSosHandoffMode();
      const outcome = await triggerAutomaticRelationAlerts({
        latitude: coords?.latitude,
        longitude: coords?.longitude,
        incidentId: res?.id || clientEventId,
        handoffMode,
      });

      setSensorBanner(
        `${trigger === "shake" ? "Shake" : `Voice (${phrase})`} SOS ${res ? "sent to server" : "queued offline"}. ${outcome.summary}`
      );
    } catch (err: any) {
      setSensorBanner(`Sensor SOS error: ${err?.message || "unknown error"}`);
    } finally {
      setTimeout(() => {
        isFiringRef.current = false;
      }, 3000);
    }
  };

  const toggleSiren = async () => {
    try {
      if (sirenPlaying || sirenDesiredRef.current) {
        sirenDesiredRef.current = false;
        setSirenPlaying(false);
        const snd = soundRef.current;
        soundRef.current = null;
        if (snd) {
          void snd
            .stopAsync()
            .catch(() => {})
            .then(() => snd.unloadAsync().catch(() => {}));
        }
      } else {
        sirenDesiredRef.current = true;
        setSirenPlaying(true);
        const { sound } = await Audio.Sound.createAsync(require("../../assets/siren.wav"));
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
      Alert.alert("Siren unavailable", "Could not play siren audio.");
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Safety sensors and triggers</Text>
      <Text style={styles.sub}>
        Configure shake gesture detection, voice phrase confirmation, and emergency helplines.
      </Text>

      {!hasConsentedContact ? (
        <View style={styles.blockedCard}>
          <View style={styles.titleGroup}>
            <Ionicons name="person-add-outline" size={22} color={Colors.warning} />
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>Add an emergency contact first</Text>
              <Text style={styles.cardSub}>
                Shake and Voice SOS triggers are blocked until at least one consented contact exists.
              </Text>
            </View>
          </View>
          <TouchableOpacity
            onPress={() => router.push("/guardians" as any)}
            style={styles.blockedAddBtn}
            accessibilityRole="button"
            accessibilityLabel="Add an emergency contact first"
          >
            <Ionicons name="person-add-outline" size={18} color={Colors.textOnPrimary} />
            <Text style={styles.blockedAddBtnText}>Add emergency contact</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {sensorBanner ? (
        <View style={styles.bannerCard} accessibilityLiveRegion="polite">
          <Ionicons name="information-circle-outline" size={18} color={Colors.warning} />
          <Text style={styles.bannerText}>{sensorBanner}</Text>
        </View>
      ) : null}

      {/* Shake Alert Card */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <View style={styles.titleGroup}>
            <Ionicons name="phone-portrait-outline" size={24} color={Colors.primary} />
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>Shake alert (3-axis)</Text>
              <Text style={styles.cardSub}>Rapid movement in X, Y, or Z arms SOS countdown</Text>
            </View>
          </View>
          <Switch
            value={shakeEnabled}
            onValueChange={setShakeEnabled}
            trackColor={{ false: Colors.border, true: Colors.primary }}
            thumbColor={Colors.textPrimary}
            accessibilityLabel="Toggle shake alert"
          />
        </View>

        <View style={styles.segRow}>
          <Text style={styles.segLabel}>Sensitivity</Text>
          <TouchableOpacity
            onPress={() => setShakeSensitivity("normal")}
            style={[styles.segBtn, shakeSensitivity === "normal" && styles.segBtnActive]}
            accessibilityRole="button"
            accessibilityState={{ selected: shakeSensitivity === "normal" }}
            accessibilityLabel="Normal shake sensitivity"
          >
            <Text style={[styles.segText, shakeSensitivity === "normal" && styles.segTextActive]}>
              Normal
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setShakeSensitivity("high")}
            style={[styles.segBtn, shakeSensitivity === "high" && styles.segBtnActive]}
            accessibilityRole="button"
            accessibilityState={{ selected: shakeSensitivity === "high" }}
            accessibilityLabel="High shake sensitivity"
          >
            <Text style={[styles.segText, shakeSensitivity === "high" && styles.segTextActive]}>
              High (easy)
            </Text>
          </TouchableOpacity>
        </View>

        {/* Live X/Y/Z telemetry bars */}
        <View style={styles.telemetryBox}>
          <Text style={styles.telemetryHeader}>
            Live 3-axis accelerometer {accelSample ? `(net ${accelSample.linearG.toFixed(2)} g)` : "(waiting...)"}
          </Text>
          <AxisBar axis="X" value={accelSample?.x ?? 0} />
          <AxisBar axis="Y" value={accelSample?.y ?? 0} />
          <AxisBar axis="Z" value={accelSample?.z ?? 0} />
        </View>
      </View>

      {/* Voice Distress Trigger Card */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <View style={styles.titleGroup}>
            <Ionicons name="mic-outline" size={24} color={Colors.primary} />
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>Voice distress trigger</Text>
              <Text style={styles.cardSub}>
                Uses phrases like &ldquo;Bachao&rdquo; or &ldquo;Save me&rdquo; with a 5s cancel window
              </Text>
            </View>
          </View>
          <Switch
            value={voiceEnabled}
            onValueChange={(v) => void handleVoiceToggle(v)}
            trackColor={{ false: Colors.border, true: Colors.primary }}
            thumbColor={Colors.textPrimary}
            accessibilityLabel="Toggle voice distress trigger"
          />
        </View>

        <View style={styles.batteryNote}>
          <Ionicons name="battery-half-outline" size={16} color={Colors.warning} />
          <Text style={styles.batteryNoteText}>
            Continuous microphone listening increases battery use and requires the app open.
          </Text>
        </View>

        <View style={styles.segRow}>
          <Text style={styles.segLabel}>Sensitivity</Text>
          <TouchableOpacity
            onPress={() => setVoiceSensitivity("normal")}
            style={[styles.segBtn, voiceSensitivity === "normal" && styles.segBtnActive]}
            accessibilityRole="button"
            accessibilityState={{ selected: voiceSensitivity === "normal" }}
            accessibilityLabel="Normal voice sensitivity"
          >
            <Text style={[styles.segText, voiceSensitivity === "normal" && styles.segTextActive]}>
              Normal
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setVoiceSensitivity("high")}
            style={[styles.segBtn, voiceSensitivity === "high" && styles.segBtnActive]}
            accessibilityRole="button"
            accessibilityState={{ selected: voiceSensitivity === "high" }}
            accessibilityLabel="High voice sensitivity"
          >
            <Text style={[styles.segText, voiceSensitivity === "high" && styles.segTextActive]}>
              High
            </Text>
          </TouchableOpacity>
        </View>

        {voiceState === "listening" ? (
          <View style={styles.listeningBox}>
            <Text style={styles.listeningTitle}>
              {voiceTriggerEngine.getEngineMode() === "speech_recognition"
                ? 'Listening for "Bachao", "Save me", or "Emergency SOS"'
                : "Microphone active — sustained shout arms 5s confirm"}
            </Text>
            <View style={styles.meterTrack}>
              <View style={[styles.meterFill, { width: `${Math.max(4, audioLevel)}%` }]} />
            </View>
            {liveTranscript ? <Text style={styles.listeningSub}>{liveTranscript}</Text> : null}
          </View>
        ) : null}

        {voiceState === "permission_denied" ? (
          <View style={styles.bannerCard}>
            <Ionicons name="mic-off-outline" size={18} color={Colors.warning} />
            <Text style={styles.bannerText}>
              Microphone permission denied. Enable it in Android app settings.
            </Text>
          </View>
        ) : null}

        <TouchableOpacity
          onPress={() => void openVoiceConfirmWindow("test phrase")}
          style={styles.testConfirmBtn}
          accessibilityRole="button"
          accessibilityLabel="Test voice confirmation countdown"
        >
          <Ionicons name="timer-outline" size={18} color={Colors.textPrimary} />
          <Text style={styles.testConfirmText}>Test 5s voice confirm window (no SMS until countdown finishes)</Text>
        </TouchableOpacity>
      </View>

      {/* Siren Card */}
      <View style={styles.card}>
        <View style={styles.titleGroup}>
          <Ionicons name="volume-high-outline" size={24} color={Colors.primary} />
          <View style={{ flex: 1 }}>
            <Text style={styles.cardTitle}>Siren alarm</Text>
            <Text style={styles.cardSub}>Loud deterrent tone from phone speaker</Text>
          </View>
        </View>
        <TouchableOpacity
          onPress={() => void toggleSiren()}
          style={[styles.sirenBtn, sirenPlaying && styles.sirenBtnActive]}
          accessibilityRole="button"
          accessibilityLabel={sirenPlaying ? "Stop siren alarm" : "Test loud siren"}
        >
          <Ionicons
            name={sirenPlaying ? "stop-circle-outline" : "volume-high-outline"}
            size={20}
            color={sirenPlaying ? Colors.textOnEmergency : Colors.textOnPrimary}
          />
          <Text style={[styles.sirenText, sirenPlaying && { color: Colors.textOnEmergency }]}>
            {sirenPlaying ? "Stop siren alarm" : "Test loud siren"}
          </Text>
        </TouchableOpacity>
      </View>

      {/* Emergency Helplines (explicitly labeled as opening dialer) */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Emergency helplines (opens dialer)</Text>
        <View style={styles.helplineGrid}>
          {HELPLINES.map((line) => (
            <TouchableOpacity
              key={line.number}
              onPress={() => void Linking.openURL(`tel:${line.number}`)}
              style={styles.helplineBtn}
              accessibilityRole="button"
              accessibilityLabel={`Call ${line.number} ${line.label}. Opens phone dialer`}
            >
              <Ionicons name={line.icon} size={18} color={Colors.primary} />
              <Text style={styles.helplineText}>
                {line.number} {line.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      {/* Voice Confirm Modal */}
      <Modal visible={Boolean(pendingVoiceConfirm)} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Ionicons name="mic" size={34} color={Colors.warning} />
            <Text style={styles.modalTitle}>Distress sound detected</Text>
            <Text style={styles.modalSub}>
              Matched &ldquo;{pendingVoiceConfirm?.phrase}&rdquo;. Sending SOS in{" "}
              {pendingVoiceConfirm?.secondsLeft ?? 0}s unless you cancel.
            </Text>
            <View style={styles.modalBtns}>
              <TouchableOpacity
                onPress={cancelVoiceConfirm}
                style={styles.modalCancelBtn}
                accessibilityRole="button"
                accessibilityLabel="Cancel voice triggered SOS"
              >
                <Text style={styles.modalCancelText}>Cancel — I am okay</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  const phrase = pendingVoiceConfirm?.phrase || "voice";
                  if (confirmTimerRef.current) clearInterval(confirmTimerRef.current);
                  setPendingVoiceConfirm(null);
                  void dispatchSensorSOS("voice_keyword", phrase);
                }}
                style={styles.modalSendBtn}
                accessibilityRole="button"
                accessibilityLabel="Confirm and send SOS now"
              >
                <Text style={styles.modalSendText}>Send SOS now</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const AxisBar: React.FC<{ axis: string; value: number }> = ({ axis, value }) => {
  const pct = Math.min(100, Math.round((Math.abs(value) / 2.5) * 100));
  return (
    <View style={styles.axisRow}>
      <Text style={styles.axisLabel}>{axis}</Text>
      <View style={styles.axisTrack}>
        <View style={[styles.axisFill, { width: `${Math.max(2, pct)}%` }]} />
      </View>
      <Text style={styles.axisVal}>{`${value >= 0 ? "+" : ""}${value.toFixed(2)} g`}</Text>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: {
    paddingHorizontal: Spacing.lg,
    paddingTop: 52,
    paddingBottom: Spacing.xxl,
    gap: Spacing.lg,
  },
  title: {
    color: Colors.textPrimary,
    fontSize: 24,
    fontWeight: "800",
    fontFamily: FontFamily.heading,
  },
  sub: { color: Colors.textSecondary, fontSize: 13, lineHeight: 18 },
  bannerCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.sm,
    backgroundColor: Colors.warningSoft,
    borderWidth: 1,
    borderColor: Colors.warningBorder,
    borderRadius: Radii.card,
    padding: Spacing.md,
  },
  bannerText: { color: Colors.textPrimary, fontSize: 12, flex: 1 },
  blockedCard: {
    backgroundColor: Colors.surfaceMuted,
    borderWidth: 1,
    borderColor: Colors.warningBorder,
    borderRadius: Radii.panel,
    padding: Spacing.lg,
    gap: Spacing.md,
  },
  blockedAddBtn: {
    minHeight: TouchTarget.min,
    borderRadius: Radii.control,
    backgroundColor: Colors.primary,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: Spacing.xs,
    paddingHorizontal: Spacing.md,
  },
  blockedAddBtnText: { color: Colors.textOnPrimary, fontSize: 14, fontWeight: "800" },
  card: {
    backgroundColor: Colors.surfaceMuted,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: Radii.panel,
    padding: Spacing.lg,
    gap: Spacing.md,
  },
  cardHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: Spacing.sm,
  },
  titleGroup: { flexDirection: "row", alignItems: "center", gap: Spacing.md, flex: 1 },
  cardTitle: {
    color: Colors.textPrimary,
    fontSize: 15,
    fontWeight: "700",
    fontFamily: FontFamily.heading,
  },
  cardSub: { color: Colors.textSecondary, fontSize: 12, marginTop: 2 },
  segRow: { flexDirection: "row", alignItems: "center", gap: Spacing.sm },
  segLabel: { color: Colors.textSecondary, fontSize: 12, fontWeight: "700" },
  segBtn: {
    minHeight: TouchTarget.min,
    paddingHorizontal: Spacing.md,
    borderRadius: Radii.control,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    justifyContent: "center",
  },
  segBtnActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  segText: { color: Colors.textPrimary, fontSize: 12, fontWeight: "700" },
  segTextActive: { color: Colors.textOnPrimary },
  telemetryBox: {
    backgroundColor: Colors.backgroundDeep,
    borderRadius: Radii.control,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: Spacing.md,
    gap: Spacing.sm,
  },
  telemetryHeader: { color: Colors.primary, fontSize: 12, fontWeight: "700" },
  axisRow: { flexDirection: "row", alignItems: "center", gap: Spacing.sm },
  axisLabel: { color: Colors.textPrimary, fontSize: 12, fontWeight: "800", width: 16 },
  axisTrack: {
    flex: 1,
    height: 10,
    backgroundColor: Colors.surfaceMuted,
    borderRadius: 5,
    overflow: "hidden",
  },
  axisFill: { height: "100%", backgroundColor: Colors.primary, borderRadius: 5 },
  axisVal: {
    color: Colors.textSecondary,
    fontSize: 12,
    width: 64,
    textAlign: "right",
    fontFamily: FontFamily.mono,
  },
  batteryNote: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.xs,
    backgroundColor: Colors.backgroundDeep,
    padding: Spacing.sm,
    borderRadius: Radii.control,
  },
  batteryNoteText: { color: Colors.textSecondary, fontSize: 12, flex: 1 },
  listeningBox: {
    backgroundColor: Colors.primarySoft,
    borderWidth: 1,
    borderColor: Colors.primaryBorder,
    borderRadius: Radii.control,
    padding: Spacing.md,
    gap: Spacing.xs,
  },
  listeningTitle: { color: Colors.primary, fontSize: 12, fontWeight: "700" },
  listeningSub: { color: Colors.textPrimary, fontSize: 12 },
  meterTrack: {
    height: 8,
    backgroundColor: Colors.backgroundDeep,
    borderRadius: 4,
    overflow: "hidden",
  },
  meterFill: { height: "100%", backgroundColor: Colors.primary },
  testConfirmBtn: {
    minHeight: TouchTarget.min,
    borderRadius: Radii.control,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: Spacing.xs,
    paddingHorizontal: Spacing.md,
  },
  testConfirmText: { color: Colors.textPrimary, fontSize: 12, fontWeight: "700", flex: 1 },
  sirenBtn: {
    minHeight: TouchTarget.min,
    borderRadius: Radii.control,
    backgroundColor: Colors.primary,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: Spacing.sm,
  },
  sirenBtnActive: { backgroundColor: Colors.emergency },
  sirenText: { color: Colors.textOnPrimary, fontSize: 14, fontWeight: "800" },
  helplineGrid: { flexDirection: "row", flexWrap: "wrap", gap: Spacing.sm },
  helplineBtn: {
    width: "48.6%",
    minHeight: TouchTarget.min,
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
  helplineText: { color: Colors.textPrimary, fontSize: 13, fontWeight: "700" },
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
    borderColor: Colors.warningBorder,
    padding: Spacing.xl,
    alignItems: "center",
    gap: Spacing.md,
  },
  modalTitle: {
    color: Colors.textPrimary,
    fontSize: 20,
    fontWeight: "800",
    fontFamily: FontFamily.heading,
  },
  modalSub: { color: Colors.textSecondary, fontSize: 14, textAlign: "center", lineHeight: 20 },
  modalBtns: { flexDirection: "row", gap: Spacing.sm, width: "100%" },
  modalCancelBtn: {
    flex: 1,
    minHeight: TouchTarget.large,
    borderRadius: Radii.control,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: Spacing.sm,
  },
  modalCancelText: { color: Colors.textPrimary, fontSize: 13, fontWeight: "700", textAlign: "center" },
  modalSendBtn: {
    flex: 1,
    minHeight: TouchTarget.large,
    borderRadius: Radii.control,
    backgroundColor: Colors.emergency,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: Spacing.sm,
  },
  modalSendText: { color: Colors.textOnEmergency, fontSize: 13, fontWeight: "800" },
});
