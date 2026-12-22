import React, { useState, useEffect, useRef } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  Switch,
  StyleSheet,
  Alert,
  Linking
} from "react-native";
import { Audio } from "expo-av";
import * as Location from "expo-location";
import { generateSecureUUID } from "../../src/utils/uuid";
import { voiceTriggerEngine, VoiceSensitivity, VoiceState } from "../../src/services/voice-trigger";
import {
  shakeDetector,
  AccelerometerSample,
  ShakeSensitivity,
} from "../../src/services/shake-detector";
import { createIncidentAPI } from "../../src/services/api";
import { offlineOutbox } from "../../src/services/offline-outbox";
import {
  getSosHandoffMode,
  triggerAutomaticRelationAlerts,
} from "../../src/services/emergency-contacts";

export default function TriggersScreen() {
  const [shakeEnabled, setShakeEnabled] = useState(() => shakeDetector.isEnabled());
  const [shakeSensitivity, setShakeSensitivity] = useState<ShakeSensitivity>(() =>
    shakeDetector.getSensitivity()
  );
  const [accelSample, setAccelSample] = useState<AccelerometerSample | null>(null);
  const [sensorSosBanner, setSensorSosBanner] = useState<string | null>(null);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [sensitivity, setSensitivity] = useState<VoiceSensitivity>("normal");
  const [voiceState, setVoiceState] = useState<VoiceState>("idle");
  const [liveTranscript, setLiveTranscript] = useState<string>("");
  const [audioLevel, setAudioLevel] = useState<number>(0);
  const [sirenPlaying, setSirenPlaying] = useState(false);
  const soundRef = useRef<Audio.Sound | null>(null);
  const isVoiceFiringRef = useRef(false);

  useEffect(() => {
    void shakeDetector.setEnabled(shakeEnabled);
  }, [shakeEnabled]);

  useEffect(() => {
    shakeDetector.setSensitivity(shakeSensitivity);
  }, [shakeSensitivity]);

  useEffect(() => {
    const unsubSamples = shakeDetector.subscribeSamples((sample) => {
      setAccelSample(sample);
    });
    return () => {
      unsubSamples();
    };
  }, []);

  useEffect(() => {
    return () => {
      void voiceTriggerEngine.stopListening();
      if (soundRef.current) {
        soundRef.current.unloadAsync();
      }
    };
  }, []);

  const handleVoiceToggle = async (value: boolean) => {
    setVoiceEnabled(value);

    if (value) {
      const ok = await voiceTriggerEngine.startListening({
        sensitivity,
        onStateChange: (state, transcript, level) => {
          setVoiceState(state);
          if (transcript !== undefined) setLiveTranscript(transcript);
          if (typeof level === "number") setAudioLevel(level);
        },
        onKeywordDetected: (keyword) => {
          setVoiceEnabled(false);
          void handleTriggerSensorSOS("voice_keyword", keyword);
        }
      });

      if (!ok) {
        setVoiceEnabled(false);
      }
    } else {
      await voiceTriggerEngine.stopListening();
      setVoiceState("idle");
      setLiveTranscript("");
      setAudioLevel(0);
    }
  };

  const handleTriggerSensorSOS = async (
    trigger: "voice_keyword" | "shake",
    keyword: string
  ) => {
    if (isVoiceFiringRef.current) {
      console.warn("[VoiceSOS] Alert dispatch already in flight; ignoring repeat trigger.");
      return;
    }
    isVoiceFiringRef.current = true;

    try {
      const clientEventId = generateSecureUUID();
      let coords: { latitude: number; longitude: number; accuracy?: number | null } | undefined;
      try {
        const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        coords = pos.coords;
      } catch {
        // Proceed without blocking if GPS unavailable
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
        share_location: true
      };

      const res = await createIncidentAPI(payload);
      if (!res) {
        await offlineOutbox.enqueue(payload);
      }

      setSensorSosBanner(
        `🚨 ${trigger === "shake" ? "Shake" : `Voice "${keyword.toUpperCase()}"`} SOS sent to guardians`
      );
      const handoffMode = await getSosHandoffMode();
      if (handoffMode !== "none") {
        void triggerAutomaticRelationAlerts({
          latitude: coords?.latitude,
          longitude: coords?.longitude,
          incidentId: res?.id || clientEventId,
          handoffMode,
        });
      }
    } catch (err) {
      console.error("[VoiceSOS] Error dispatching voice SOS:", err);
    } finally {
      setTimeout(() => {
        isVoiceFiringRef.current = false;
      }, 3000);
    }
  };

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
      Alert.alert("Siren", "Playing alert siren audio");
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.stepBadge}>STEP 2 - SAFETY SENSORS & TRIGGERS</Text>

      <Text style={styles.title}>Safety Sensors & Triggers ⚡</Text>
      <Text style={styles.sub}>Configure gesture detection, voice commands, and emergency triggers.</Text>

      {/* Shake Alert */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <View style={styles.titleGroup}>
            <Text style={styles.cardIcon}>📱</Text>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>Shake Alert (3-Axis X/Y/Z)</Text>
              <Text style={styles.cardSub}>Rapid shake in X, Y, or Z triggers SOS countdown</Text>
            </View>
          </View>
          <Switch
            value={shakeEnabled}
            onValueChange={setShakeEnabled}
            trackColor={{ false: "#374151", true: "#be185d" }}
            thumbColor={shakeEnabled ? "#fef2f2" : "#9ca3af"}
          />
        </View>

        <View style={styles.sensitivityRow}>
          <Text style={styles.sensitivityLabel}>Shake Sensitivity:</Text>
          <TouchableOpacity
            onPress={() => setShakeSensitivity("normal")}
            style={[styles.sensBtn, shakeSensitivity === "normal" && styles.sensBtnActive]}
          >
            <Text style={styles.sensBtnText}>Normal</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setShakeSensitivity("high")}
            style={[styles.sensBtn, shakeSensitivity === "high" && styles.sensBtnActive]}
          >
            <Text style={styles.sensBtnText}>High (Easy)</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.accelTelemetryBox}>
          <Text style={styles.accelTelemetryText}>
            {accelSample
              ? `X: ${accelSample.x.toFixed(2)}g  Y: ${accelSample.y.toFixed(2)}g  Z: ${accelSample.z.toFixed(2)}g  |  Net: ${accelSample.linearG.toFixed(2)}g`
              : "Sensor initializing — move phone in X, Y, or Z..."}
          </Text>
        </View>

        {sensorSosBanner && (
          <View style={styles.stateBannerDetected}>
            <Text style={styles.stateTitleDetected}>{sensorSosBanner}</Text>
          </View>
        )}
      </View>

      {/* Voice Trigger Card */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <View style={styles.titleGroup}>
            <Text style={styles.cardIcon}>🗣️</Text>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>Voice Trigger ("Help" / "Bachao")</Text>
              <Text style={styles.cardSub}>Keyword voice recognition engine</Text>
            </View>
          </View>
          <Switch
            value={voiceEnabled}
            onValueChange={handleVoiceToggle}
            trackColor={{ false: "#374151", true: "#be185d" }}
            thumbColor={voiceEnabled ? "#fef2f2" : "#9ca3af"}
          />
        </View>

        <View style={styles.sensitivityRow}>
          <Text style={styles.sensitivityLabel}>Sensitivity:</Text>
          <TouchableOpacity
            onPress={() => setSensitivity("normal")}
            style={[styles.sensBtn, sensitivity === "normal" && styles.sensBtnActive]}
          >
            <Text style={styles.sensBtnText}>Normal (Shout)</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setSensitivity("high")}
            style={[styles.sensBtn, sensitivity === "high" && styles.sensBtnActive]}
          >
            <Text style={styles.sensBtnText}>High (Sensitive)</Text>
          </TouchableOpacity>
        </View>

        {/* UI State Readouts */}
        {voiceState === "listening" && (
          <View style={styles.stateBannerListening}>
            <Text style={styles.stateTitleListening}>
              {voiceTriggerEngine.getEngineMode() === "speech_recognition"
                ? '🎙️ Listening for "Help" or "Bachao"...'
                : "🎙️ Android Voice Distress Mic Active"}
            </Text>
            <View style={styles.meterTrack}>
              <View style={[styles.meterFill, { width: `${Math.max(4, audioLevel)}%` }]} />
            </View>
            {liveTranscript ? (
              <Text style={styles.transcriptText}>{liveTranscript}</Text>
            ) : (
              <Text style={styles.transcriptSub}>Speak or shout clearly near device microphone</Text>
            )}
          </View>
        )}

        {voiceState === "detected" && (
          <View style={styles.stateBannerDetected}>
            <Text style={styles.stateTitleDetected}>🚨 VOICE DISTRESS DETECTED!</Text>
            <Text style={styles.stateSubDetected}>Triggering emergency voice SOS alert...</Text>
          </View>
        )}

        {voiceState === "permission_denied" && (
          <View style={styles.stateBannerDenied}>
            <Text style={styles.stateTitleDenied}>⚠️ Microphone Permission Denied</Text>
            <Text style={styles.stateSubDenied}>Please enable microphone permission in device settings.</Text>
          </View>
        )}

        <View style={[styles.manualVoiceRow, { marginTop: 12 }]}>
          <TouchableOpacity
            onPress={() => void handleTriggerSensorSOS("voice_keyword", "help")}
            style={[styles.manualVoiceSimBtn, { flex: 1 }]}
          >
            <Text style={styles.manualVoiceSimText}>Quick Trigger "Help" 🗣️</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => void handleTriggerSensorSOS("voice_keyword", "bachao")}
            style={[styles.manualVoiceSimBtn, { flex: 1, backgroundColor: "#9d174d" }]}
          >
            <Text style={styles.manualVoiceSimText}>Quick Trigger "Bachao" 🗣️</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Siren Sound Test */}
      <View style={styles.card}>
        <View style={styles.titleGroup}>
          <Text style={styles.cardIcon}>📢</Text>
          <View>
            <Text style={styles.cardTitle}>Siren Audio Horn</Text>
            <Text style={styles.cardSub}>Loud deterrent alarm audio trigger</Text>
          </View>
        </View>

        <TouchableOpacity
          onPress={toggleSiren}
          style={[styles.sirenBtn, sirenPlaying && styles.sirenBtnActive]}
        >
          <Text style={styles.sirenBtnText}>
            {sirenPlaying ? "🔊 Stop Siren Alarm" : "📢 Test Play Loud Siren"}
          </Text>
        </TouchableOpacity>
      </View>

      {/* Helpline Dialers */}
      <View style={styles.dialerSection}>
        <Text style={styles.dialerTitle}>Emergency Helpline Hand-offs</Text>
        <View style={styles.dialerGrid}>
          <TouchableOpacity onPress={() => Linking.openURL("tel:112")} style={styles.dialerPill}>
            <Text style={styles.dialerPillText}>📞 112 Emergency</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => Linking.openURL("tel:1091")} style={styles.dialerPill}>
            <Text style={styles.dialerPillText}>📞 1091 Women</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => Linking.openURL("tel:1930")} style={styles.dialerPill}>
            <Text style={styles.dialerPillText}>📞 1930 Cyber</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => Linking.openURL("tel:1098")} style={styles.dialerPill}>
            <Text style={styles.dialerPillText}>📞 1098 Child</Text>
          </TouchableOpacity>
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#080d1a" },
  content: { paddingHorizontal: 16, paddingTop: 54, paddingBottom: 40 },
  stepBadge: { color: "#ec4899", fontSize: 11, fontWeight: "900", letterSpacing: 0.5, marginBottom: 4 },
  title: { color: "#FFFFFF", fontSize: 26, fontWeight: "900", marginBottom: 4 },
  sub: { color: "#94a3b8", fontSize: 13, marginBottom: 20 },
  card: { backgroundColor: "#0d1527", borderWidth: 1, borderColor: "#1e293b", padding: 18, borderRadius: 20, marginBottom: 14 },
  cardHeaderRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  titleGroup: { flexDirection: "row", alignItems: "center", gap: 12, flex: 1 },
  cardIcon: { fontSize: 24 },
  cardTitle: { color: "#FFFFFF", fontSize: 15, fontWeight: "800" },
  cardSub: { color: "#94a3b8", fontSize: 12, marginTop: 2 },
  stateBannerListening: { marginTop: 14, backgroundColor: "#064e3b", borderWidth: 1, borderColor: "#34d399", padding: 12, borderRadius: 12 },
  stateTitleListening: { color: "#d1fae5", fontWeight: "800", fontSize: 13 },
  sensitivityRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 12 },
  sensitivityLabel: { color: "#94a3b8", fontSize: 12, fontWeight: "700" },
  sensBtn: { backgroundColor: "#1e293b", paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, borderWidth: 1, borderColor: "#334155" },
  sensBtnActive: { backgroundColor: "#9d174d", borderColor: "#ec4899" },
  sensBtnText: { color: "#f8fafc", fontSize: 11, fontWeight: "700" },
  meterTrack: { height: 8, backgroundColor: "#022c22", borderRadius: 4, overflow: "hidden", marginTop: 8, marginBottom: 6 },
  meterFill: { height: "100%", backgroundColor: "#34d399", borderRadius: 4 },
  transcriptText: { color: "#a7f3d0", fontSize: 12, marginTop: 4, fontStyle: "italic" },
  transcriptSub: { color: "#a7f3d0", fontSize: 11, marginTop: 2 },
  stateBannerDetected: { marginTop: 14, backgroundColor: "#450a0a", borderWidth: 1, borderColor: "#dc2626", padding: 12, borderRadius: 12 },
  stateTitleDetected: { color: "#fef2f2", fontWeight: "900", fontSize: 14 },
  stateSubDetected: { color: "#fecaca", fontSize: 12, marginTop: 2 },
  stateBannerDenied: { marginTop: 14, backgroundColor: "#451a03", borderWidth: 1, borderColor: "#d97706", padding: 12, borderRadius: 12 },
  stateTitleDenied: { color: "#fef3c7", fontWeight: "800", fontSize: 13 },
  stateSubDenied: { color: "#fde68a", fontSize: 12, marginTop: 2 },
  stateBannerUnavailable: { marginTop: 14, backgroundColor: "#1e293b", borderWidth: 1, borderColor: "#334155", padding: 12, borderRadius: 12 },
  stateTitleUnavailable: { color: "#cbd5e1", fontWeight: "700", fontSize: 12, marginBottom: 8 },
  accelTelemetryBox: { marginTop: 12, backgroundColor: "#090e1d", borderWidth: 1, borderColor: "#1e293b", borderRadius: 10, paddingVertical: 8, paddingHorizontal: 10 },
  accelTelemetryText: { color: "#38bdf8", fontSize: 11, fontWeight: "700", fontVariant: ["tabular-nums"] },
  manualVoiceRow: { flexDirection: "row", gap: 10 },
  manualVoiceSimBtn: { backgroundColor: "#be185d", paddingVertical: 10, borderRadius: 10, alignItems: "center" },
  manualVoiceSimText: { color: "#FFFFFF", fontWeight: "800", fontSize: 13 },
  sirenBtn: { backgroundColor: "#be185d", paddingVertical: 14, borderRadius: 14, alignItems: "center", marginTop: 14 },
  sirenBtnActive: { backgroundColor: "#ef4444" },
  sirenBtnText: { color: "#FFFFFF", fontWeight: "900", fontSize: 14 },
  dialerSection: { marginTop: 14 },
  dialerTitle: { color: "#ec4899", fontSize: 12, fontWeight: "800", textTransform: "uppercase", marginBottom: 12 },
  dialerGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  dialerPill: { backgroundColor: "#0d1527", borderWidth: 1, borderColor: "#1e293b", paddingVertical: 12, paddingHorizontal: 16, borderRadius: 14 },
  dialerPillText: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" }
});
