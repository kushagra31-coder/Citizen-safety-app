import AsyncStorage from "@react-native-async-storage/async-storage";

export interface TrailPoint {
  latitude: number;
  longitude: number;
  accuracy?: number | null;
  timestamp: string;
}

type TrailListener = (trail: TrailPoint[]) => void;

const TRAIL_STORAGE_KEY = "CITIZEN_SAFETY_LOCATION_TRAIL_V1";
const LAST_KNOWN_KEY = "CITIZEN_SAFETY_LAST_KNOWN_COORD_V1";
const MIN_STEP_METERS = 8; // Ignore sub-8m GPS drift jitter
const MAX_TRAIL_POINTS = 500;

export const MAX_ACCEPTABLE_ACCURACY_M = 65;
export const MAX_PLAUSIBLE_SPEED_MPS = 45; // ~162 km/h ceiling to filter GPS jumps

/**
 * Computes great-circle distance between two coordinates in meters (Haversine formula).
 */
export function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function isValidCoordinate(lat: unknown, lon: unknown): boolean {
  return (
    typeof lat === "number" &&
    typeof lon === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180 &&
    !(lat === 0 && lon === 0)
  );
}

/**
 * Filters noisy GPS fixes and implausible teleport jumps that draw fake straight diagonal lines.
 */
export function filterOutlierPoints(
  points: TrailPoint[],
  options?: { maxAccuracyM?: number; maxSpeedMps?: number }
): TrailPoint[] {
  if (!Array.isArray(points) || points.length === 0) return [];
  const maxAcc = options?.maxAccuracyM ?? MAX_ACCEPTABLE_ACCURACY_M;
  const maxSpeed = options?.maxSpeedMps ?? MAX_PLAUSIBLE_SPEED_MPS;

  const kept: TrailPoint[] = [];
  for (const pt of points) {
    if (!pt || !isValidCoordinate(pt.latitude, pt.longitude)) continue;
    if (typeof pt.accuracy === "number" && Number.isFinite(pt.accuracy) && pt.accuracy > maxAcc) {
      continue;
    }

    const prev = kept[kept.length - 1];
    if (prev) {
      const distM = haversineMeters(prev.latitude, prev.longitude, pt.latitude, pt.longitude);
      const tPrev = Date.parse(prev.timestamp);
      const tCurr = Date.parse(pt.timestamp);
      if (Number.isFinite(tPrev) && Number.isFinite(tCurr) && tCurr > tPrev) {
        const dtSec = (tCurr - tPrev) / 1000;
        const speedMps = distM / dtSec;
        if (speedMps > maxSpeed && distM > 250) {
          continue;
        }
      } else if (distM > 10000) {
        // Without valid increasing timestamps, drop >10km instant jumps
        continue;
      }
    }

    kept.push(pt);
  }
  return kept;
}

/**
 * Total travelled distance in kilometers across filtered, ordered GPS trail points.
 */
export function calculateTrailDistanceKm(points: TrailPoint[]): number {
  const clean = filterOutlierPoints(points);
  if (clean.length < 2) return 0;
  let totalMeters = 0;
  for (let i = 1; i < clean.length; i++) {
    totalMeters += haversineMeters(
      clean[i - 1].latitude,
      clean[i - 1].longitude,
      clean[i].latitude,
      clean[i].longitude
    );
  }
  return totalMeters / 1000;
}

class LocationTrailService {
  private trail: TrailPoint[] = [];
  private loaded = false;
  private listeners: Set<TrailListener> = new Set();

  private notify() {
    const snapshot = [...this.trail];
    this.listeners.forEach((cb) => cb(snapshot));
  }

  public subscribe(listener: TrailListener): () => void {
    this.listeners.add(listener);
    if (this.loaded) {
      listener([...this.trail]);
    } else {
      void this.getTrail().then((list) => listener(list));
    }
    return () => {
      this.listeners.delete(listener);
    };
  }

  public async getLastKnownStoredPoint(): Promise<TrailPoint | null> {
    try {
      const raw = await AsyncStorage.getItem(LAST_KNOWN_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as TrailPoint;
        if (parsed && isValidCoordinate(parsed.latitude, parsed.longitude)) {
          return parsed;
        }
      }
    } catch {
      // Ignore storage read failure
    }
    const existing = await this.getTrail();
    return existing.length > 0 ? existing[existing.length - 1] : null;
  }

  public async getTrail(): Promise<TrailPoint[]> {
    if (this.loaded) return [...this.trail];
    try {
      const raw = await AsyncStorage.getItem(TRAIL_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          this.trail = filterOutlierPoints(parsed);
        }
      }
    } catch (err) {
      console.warn("[LocationTrail] Failed reading trail:", err);
    }
    this.loaded = true;
    return [...this.trail];
  }

  public async addPoint(input: {
    latitude: number;
    longitude: number;
    accuracy?: number | null;
    timestamp?: string;
  }): Promise<TrailPoint[]> {
    if (!isValidCoordinate(input.latitude, input.longitude)) {
      return [...this.trail];
    }

    const nextPoint: TrailPoint = {
      latitude: input.latitude,
      longitude: input.longitude,
      accuracy: input.accuracy ?? null,
      timestamp: input.timestamp || new Date().toISOString(),
    };

    // Always persist last-known real fix when accuracy is reasonable
    if (typeof input.accuracy !== "number" || input.accuracy <= 120) {
      void AsyncStorage.setItem(LAST_KNOWN_KEY, JSON.stringify(nextPoint)).catch(() => {});
    }

    await this.getTrail();

    // Reject noisy GPS fixes from trace line
    if (typeof input.accuracy === "number" && input.accuracy > MAX_ACCEPTABLE_ACCURACY_M) {
      return [...this.trail];
    }

    const last = this.trail[this.trail.length - 1];
    if (last) {
      const dist = haversineMeters(
        last.latitude,
        last.longitude,
        nextPoint.latitude,
        nextPoint.longitude
      );
      if (dist < MIN_STEP_METERS) {
        return [...this.trail];
      }
      const dtSec = Math.max(1, (Date.parse(nextPoint.timestamp) - Date.parse(last.timestamp)) / 1000);
      if (dist / dtSec > MAX_PLAUSIBLE_SPEED_MPS && dist > 250) {
        return [...this.trail];
      }
    }

    this.trail = [...this.trail, nextPoint].slice(-MAX_TRAIL_POINTS);
    this.notify();

    try {
      await AsyncStorage.setItem(TRAIL_STORAGE_KEY, JSON.stringify(this.trail));
    } catch (err) {
      console.warn("[LocationTrail] Failed persisting trail:", err);
    }
    return [...this.trail];
  }

  public async clearTrail(): Promise<TrailPoint[]> {
    this.trail = [];
    this.loaded = true;
    this.notify();
    try {
      await AsyncStorage.removeItem(TRAIL_STORAGE_KEY);
    } catch (err) {
      console.warn("[LocationTrail] Failed clearing trail:", err);
    }
    return [];
  }
}

export const locationTrailService = new LocationTrailService();
