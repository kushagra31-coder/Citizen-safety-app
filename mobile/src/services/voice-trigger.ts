import { Audio } from "expo-av";
import { Platform } from "react-native";

export type VoiceState = "idle" | "listening" | "detected" | "permission_denied" | "unavailable";
export type VoiceSensitivity = "normal" | "high";

export interface VoiceTriggerOptions {
  onStateChange: (state: VoiceState, transcript?: string, audioLevel?: number) => void;
  onKeywordDetected: (keyword: string) => void;
  sensitivity?: VoiceSensitivity;
}

export interface AcousticWindowState {
  baselineDb: number;
  sampleCount: number;
  peakTimestamps: number[];
  sustainedStartMs: number | null;
  lastPeakAt: number;
  currentlyAboveThreshold: boolean;
}

export function normalizeMeteringDb(db: number): number {
  const clamped = Math.max(-60, Math.min(0, db));
  return Math.round(((clamped + 60) / 60) * 100);
}

export function createInitialAcousticState(): AcousticWindowState {
  return {
    baselineDb: -48,
    sampleCount: 0,
    peakTimestamps: [],
    sustainedStartMs: null,
    lastPeakAt: 0,
    currentlyAboveThreshold: false,
  };
}

/**
 * Evaluates a live microphone dBFS sample for vocal distress shouts (e.g. "HELP! HELP!" or "BACHAO!").
 * Returns true if 2+ distinct vocal bursts occur within 4s or a sustained loud shout lasts >= 1.4s.
 */
export function evaluateAcousticDistressBurst(
  state: AcousticWindowState,
  meteringDb: number,
  nowMs: number,
  sensitivity: VoiceSensitivity = "normal"
): { triggered: boolean; keyword: string; thresholdDb: number; levelPercent: number } {
  const levelPercent = normalizeMeteringDb(meteringDb);
  const deltaDb = sensitivity === "high" ? 14 : 18;
  const minThresholdDb = sensitivity === "high" ? -24 : -18;

  if (state.sampleCount < 8) {
    state.baselineDb =
      state.sampleCount === 0 ? meteringDb : state.baselineDb * 0.7 + meteringDb * 0.3;
    state.sampleCount += 1;
    return {
      triggered: false,
      keyword: "",
      thresholdDb: Math.max(minThresholdDb, state.baselineDb + deltaDb),
      levelPercent,
    };
  }

  const thresholdDb = Math.max(minThresholdDb, Math.min(-10, state.baselineDb + deltaDb));

  if (meteringDb < thresholdDb - 4) {
    state.baselineDb = state.baselineDb * 0.95 + meteringDb * 0.05;
  }

  state.peakTimestamps = state.peakTimestamps.filter((ts) => nowMs - ts <= 4000);

  if (meteringDb >= thresholdDb) {
    if (!state.currentlyAboveThreshold && nowMs - state.lastPeakAt >= 280) {
      state.peakTimestamps.push(nowMs);
      state.lastPeakAt = nowMs;
    }
    state.currentlyAboveThreshold = true;
    if (state.sustainedStartMs === null) {
      state.sustainedStartMs = nowMs;
    }

    if (state.peakTimestamps.length >= 2) {
      return { triggered: true, keyword: "voice_distress_burst", thresholdDb, levelPercent };
    }
    if (
      state.sustainedStartMs !== null &&
      nowMs - state.sustainedStartMs >= 1400 &&
      meteringDb >= thresholdDb + 4
    ) {
      return { triggered: true, keyword: "voice_distress_cry", thresholdDb, levelPercent };
    }
  } else {
    state.currentlyAboveThreshold = false;
    state.sustainedStartMs = null;
  }

  return { triggered: false, keyword: "", thresholdDb, levelPercent };
}

export class VoiceTriggerEngine {
  private recognition: any = null;
  private recording: Audio.Recording | null = null;
  private rotateTimer: any = null;
  private isListening = false;
  private lastTriggerTime = 0;
  private options: VoiceTriggerOptions | null = null;
  private isWebSpeechSupported = false;
  private acousticState: AcousticWindowState = createInitialAcousticState();

  constructor() {
    this.checkSupport();
  }

  private checkSupport() {
    if (Platform.OS === "web" && typeof window !== "undefined") {
      const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      this.isWebSpeechSupported = !!SpeechRecognition;
    } else {
      const globalRec = (globalThis as any).SpeechRecognition || (globalThis as any).webkitSpeechRecognition;
      this.isWebSpeechSupported = !!globalRec;
    }
  }

  public getIsSupported(): boolean {
    return this.isWebSpeechSupported || Platform.OS === "android" || Platform.OS === "ios";
  }

  public getEngineMode(): "speech_recognition" | "acoustic_mic" {
    return this.isWebSpeechSupported ? "speech_recognition" : "acoustic_mic";
  }

  public async requestPermissions(): Promise<boolean> {
    try {
      if ((Audio as any)?.requestPermissionsAsync) {
        const audioStatus = await (Audio as any).requestPermissionsAsync();
        if (audioStatus && audioStatus.status !== "granted") {
          return false;
        }
      }

      if (Platform.OS === "web" && typeof navigator !== "undefined" && navigator.mediaDevices?.getUserMedia) {
        await navigator.mediaDevices.getUserMedia({ audio: true });
      }

      return true;
    } catch (err) {
      console.warn("[VoiceTrigger] Permission request failed:", err);
      return false;
    }
  }

  public async startListening(options: VoiceTriggerOptions): Promise<boolean> {
    this.options = options;

    const hasPermission = await this.requestPermissions();
    if (!hasPermission) {
      this.options.onStateChange("permission_denied", undefined, 0);
      return false;
    }

    if (this.isWebSpeechSupported) {
      return this.startWebSpeechEngine();
    }

    if (Platform.OS === "android" || Platform.OS === "ios") {
      return this.startNativeAcousticEngine();
    }

    this.options.onStateChange("unavailable", undefined, 0);
    return false;
  }

  private startWebSpeechEngine(): boolean {
    try {
      const SpeechRecognition =
        (window as any).SpeechRecognition ||
        (window as any).webkitSpeechRecognition ||
        (globalThis as any).SpeechRecognition ||
        (globalThis as any).webkitSpeechRecognition;

      this.recognition = new SpeechRecognition();
      this.recognition.continuous = true;
      this.recognition.interimResults = true;
      this.recognition.lang = "en-US";

      this.recognition.onstart = () => {
        this.isListening = true;
        this.options?.onStateChange("listening", 'Speech engine listening for "Bachao", "Save me", or "Emergency SOS"...', 25);
      };

      this.recognition.onresult = (event: any) => {
        for (let i = event.resultIndex; i < event.results.length; ++i) {
          const transcript = event.results[i][0].transcript.toLowerCase().trim();
          this.options?.onStateChange("listening", transcript, 70);

          // Avoid bare "help" false positives; require distinct distress phrases
          const matchedPhrase = [
            "bachao",
            "save me",
            "emergency sos",
            "help me now",
            "madad karo",
          ].find((phrase) => transcript.includes(phrase));

          if (matchedPhrase) {
            const now = Date.now();
            if (now - this.lastTriggerTime > 5000) {
              this.lastTriggerTime = now;
              this.options?.onStateChange("detected", transcript, 100);
              this.options?.onKeywordDetected(matchedPhrase);
              void this.stopListening();
              return;
            }
          }
        }
      };

      this.recognition.onerror = (event: any) => {
        console.warn("[VoiceTrigger] Recognition error:", event.error);
        if (event.error === "not-allowed" || event.error === "service-not-allowed") {
          this.options?.onStateChange("permission_denied", undefined, 0);
        }
      };

      this.recognition.onend = () => {
        this.isListening = false;
        this.options?.onStateChange("idle", undefined, 0);
      };

      this.recognition.start();
      return true;
    } catch (err) {
      console.warn("[VoiceTrigger] Failed starting speech engine:", err);
      return false;
    }
  }

  private async startNativeAcousticRecording(): Promise<boolean> {
    if (this.recording) {
      try {
        await this.recording.stopAndUnloadAsync();
      } catch {
        // Ignore cleanup errors
      }
      this.recording = null;
    }

    await Audio.setAudioModeAsync({
      allowsRecordingIOS: true,
      playsInSilentModeIOS: true,
      shouldDuckAndroid: true,
      playThroughEarpieceAndroid: false,
    });

    const recordingOptions: Audio.RecordingOptions = {
      ...Audio.RecordingOptionsPresets.LOW_QUALITY,
      isMeteringEnabled: true,
    };

    const { recording } = await Audio.Recording.createAsync(
      recordingOptions,
      (status) => {
        if (!this.isListening || !status.isRecording) return;
        const db = typeof status.metering === "number" ? status.metering : -55;
        const result = evaluateAcousticDistressBurst(
          this.acousticState,
          db,
          Date.now(),
          this.options?.sensitivity || "normal"
        );

        const statusNote =
          this.acousticState.sampleCount < 8
            ? "Calibrating ambient room noise..."
            : `Mic active (${Math.round(db)} dBFS) — sustained shout triggers confirm countdown`;

        this.options?.onStateChange("listening", statusNote, result.levelPercent);

        if (result.triggered) {
          const now = Date.now();
          if (now - this.lastTriggerTime > 5000) {
            this.lastTriggerTime = now;
            this.options?.onStateChange("detected", `Vocal distress detected (${Math.round(db)} dBFS)`, 100);
            this.options?.onKeywordDetected(result.keyword);
            void this.stopListening();
          }
        }
      },
      120
    );

    this.recording = recording;
    return true;
  }

  private async startNativeAcousticEngine(): Promise<boolean> {
    try {
      this.acousticState = createInitialAcousticState();
      this.isListening = true;
      await this.startNativeAcousticRecording();
      this.options?.onStateChange("listening", "Calibrating ambient room noise...", 10);

      if (this.rotateTimer) clearInterval(this.rotateTimer);
      this.rotateTimer = setInterval(() => {
        if (this.isListening) {
          void this.startNativeAcousticRecording().catch(() => {});
        }
      }, 45000);

      return true;
    } catch (err) {
      console.warn("[VoiceTrigger] Native mic acoustic engine failed:", err);
      this.isListening = false;
      this.options?.onStateChange("unavailable", undefined, 0);
      return false;
    }
  }

  public async stopListening() {
    this.isListening = false;
    if (this.rotateTimer) {
      clearInterval(this.rotateTimer);
      this.rotateTimer = null;
    }
    if (this.recognition) {
      try {
        this.recognition.stop();
      } catch {
        // Ignore stop errors
      }
      this.recognition = null;
    }
    if (this.recording) {
      const activeRec = this.recording;
      this.recording = null;
      try {
        await activeRec.stopAndUnloadAsync();
      } catch {
        // Ignore unload errors
      }
    }
    this.options?.onStateChange("idle", undefined, 0);
  }
}

export const voiceTriggerEngine = new VoiceTriggerEngine();
