import * as Sensors from "expo-sensors";

const Accelerometer = (Sensors as any).Accelerometer;

export type ShakeSensitivity = "normal" | "high";

export interface AccelerometerSample {
  x: number;
  y: number;
  z: number;
  totalG: number;
  linearG: number;
  deltaG: number;
  timestamp: number;
}

export interface ShakeDetectorOptions {
  threshold?: number;
  requiredPeaks?: number;
  windowMs?: number;
  cooldownMs?: number;
  sensitivity?: ShakeSensitivity;
  onShakeDetected?: () => void;
}

type ShakeListener = () => void;
type SampleListener = (sample: AccelerometerSample) => void;

const SAMPLE_INTERVAL_MS = 80; // Android 12+ caps at 200ms without HIGH_SAMPLING_RATE_SENSORS; works at both 80ms and 200ms
const MIN_PEAK_GAP_MS = 140;
const UI_SAMPLE_THROTTLE_MS = 120;

const SENSITIVITY_THRESHOLDS: Record<
  ShakeSensitivity,
  { linearG: number; deltaG: number; totalG: number; windowMs: number; requiredPeaks: number }
> = {
  normal: { linearG: 0.85, deltaG: 1.15, totalG: 1.9, windowMs: 2000, requiredPeaks: 2 },
  high: { linearG: 0.55, deltaG: 0.8, totalG: 1.55, windowMs: 2200, requiredPeaks: 2 },
};

export class ShakeDetector {
  private subscription: { remove?: () => void } | null = null;
  private peakTimestamps: number[] = [];
  private lastPeakTime: number = 0;
  private lastTriggerTime: number = 0;
  private lastUiEmitTime: number = 0;
  private isListening: boolean = false;
  private isAvailable: boolean = false;
  private enabled: boolean = true;
  private sensitivity: ShakeSensitivity = "normal";
  private cooldownMs: number = 5000;

  // Low-pass gravity filter & previous sample for jerk (deltaG) calculation
  private hasBaseline: boolean = false;
  private gx: number = 0;
  private gy: number = 0;
  private gz: number = 1;
  private prevX: number = 0;
  private prevY: number = 0;
  private prevZ: number = 1;

  private shakeListeners: Set<ShakeListener> = new Set();
  private sampleListeners: Set<SampleListener> = new Set();

  public async init(): Promise<boolean> {
    try {
      if (Accelerometer && typeof Accelerometer.isAvailableAsync === "function") {
        this.isAvailable = await Accelerometer.isAvailableAsync();
      } else {
        this.isAvailable = false;
      }
    } catch {
      this.isAvailable = false;
    }
    return this.isAvailable;
  }

  public getIsAvailable(): boolean {
    return this.isAvailable;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public getSensitivity(): ShakeSensitivity {
    return this.sensitivity;
  }

  public setSensitivity(sensitivity: ShakeSensitivity) {
    this.sensitivity = sensitivity;
    this.peakTimestamps = [];
  }

  public async setEnabled(enabled: boolean): Promise<boolean> {
    this.enabled = enabled;
    if (!enabled) {
      this.peakTimestamps = [];
      if (this.sampleListeners.size === 0) {
        this.stopHardware();
      }
      return false;
    }
    return this.ensureHardwareStarted();
  }

  public subscribeShake(listener: ShakeListener): () => void {
    this.shakeListeners.add(listener);
    if (this.enabled) {
      void this.ensureHardwareStarted();
    }
    return () => {
      this.shakeListeners.delete(listener);
      if (this.shakeListeners.size === 0 && this.sampleListeners.size === 0) {
        this.stopHardware();
      }
    };
  }

  public subscribeSamples(listener: SampleListener): () => void {
    this.sampleListeners.add(listener);
    void this.ensureHardwareStarted();
    return () => {
      this.sampleListeners.delete(listener);
      if (this.shakeListeners.size === 0 && this.sampleListeners.size === 0) {
        this.stopHardware();
      }
    };
  }

  /**
   * Backward-compatible start helper; registers listener without clobbering other subscribers.
   */
  public async start(options: ShakeDetectorOptions): Promise<boolean> {
    if (options.sensitivity) {
      this.sensitivity = options.sensitivity;
    }
    if (typeof options.cooldownMs === "number" && options.cooldownMs > 0) {
      this.cooldownMs = options.cooldownMs;
    }
    if (options.onShakeDetected) {
      this.shakeListeners.add(options.onShakeDetected);
    }
    this.enabled = true;
    return this.ensureHardwareStarted();
  }

  public stop() {
    this.enabled = false;
    this.peakTimestamps = [];
    if (this.sampleListeners.size === 0) {
      this.stopHardware();
    }
  }

  private async ensureHardwareStarted(): Promise<boolean> {
    if (this.isListening && this.subscription) {
      return true;
    }

    await this.init();
    if (!this.isAvailable) {
      console.warn("[ShakeDetector] Accelerometer hardware unavailable on this device/environment");
      return false;
    }

    try {
      if (typeof Accelerometer.setUpdateInterval === "function") {
        Accelerometer.setUpdateInterval(SAMPLE_INTERVAL_MS);
      }

      this.hasBaseline = false;
      this.peakTimestamps = [];
      this.subscription = Accelerometer.addListener((data: { x?: number; y?: number; z?: number }) => {
        this.processSample(data);
      });

      this.isListening = true;
      return true;
    } catch (err) {
      console.warn("[ShakeDetector] Failed starting accelerometer subscription:", err);
      this.isListening = false;
      return false;
    }
  }

  private stopHardware() {
    this.isListening = false;
    this.hasBaseline = false;
    this.peakTimestamps = [];
    if (this.subscription) {
      try {
        this.subscription.remove?.();
      } catch {
        // Ignore cleanup errors on unmount
      }
      this.subscription = null;
    }
  }

  private processSample(data: { x?: number; y?: number; z?: number }) {
    const x = Number(data?.x ?? 0);
    const y = Number(data?.y ?? 0);
    const z = Number(data?.z ?? 0);
    const now = Date.now();

    if (!this.hasBaseline) {
      this.gx = x;
      this.gy = y;
      this.gz = z;
      this.prevX = x;
      this.prevY = y;
      this.prevZ = z;
      this.hasBaseline = true;
    }

    // Low-pass filter isolates orientation gravity vector across X, Y, Z
    const alpha = 0.72;
    this.gx = alpha * this.gx + (1 - alpha) * x;
    this.gy = alpha * this.gy + (1 - alpha) * y;
    this.gz = alpha * this.gz + (1 - alpha) * z;

    const totalG = Math.sqrt(x * x + y * y + z * z);
    const linearG = Math.sqrt(
      (x - this.gx) * (x - this.gx) +
        (y - this.gy) * (y - this.gy) +
        (z - this.gz) * (z - this.gz)
    );
    const deltaG = Math.sqrt(
      (x - this.prevX) * (x - this.prevX) +
        (y - this.prevY) * (y - this.prevY) +
        (z - this.prevZ) * (z - this.prevZ)
    );

    this.prevX = x;
    this.prevY = y;
    this.prevZ = z;

    if (this.sampleListeners.size > 0 && now - this.lastUiEmitTime >= UI_SAMPLE_THROTTLE_MS) {
      this.lastUiEmitTime = now;
      const sample: AccelerometerSample = { x, y, z, totalG, linearG, deltaG, timestamp: now };
      this.sampleListeners.forEach((cb) => cb(sample));
    }

    if (!this.enabled || this.shakeListeners.size === 0) return;
    if (now - this.lastTriggerTime < this.cooldownMs) return;

    const cfg = SENSITIVITY_THRESHOLDS[this.sensitivity];
    const isPeak = linearG >= cfg.linearG || deltaG >= cfg.deltaG || totalG >= cfg.totalG;

    if (isPeak && now - this.lastPeakTime >= MIN_PEAK_GAP_MS) {
      this.lastPeakTime = now;
      this.peakTimestamps = this.peakTimestamps.filter((t) => now - t <= cfg.windowMs);
      this.peakTimestamps.push(now);

      if (this.peakTimestamps.length >= cfg.requiredPeaks) {
        this.lastTriggerTime = now;
        this.peakTimestamps = [];
        this.shakeListeners.forEach((cb) => cb());
      }
    }
  }
}

export const shakeDetector = new ShakeDetector();
