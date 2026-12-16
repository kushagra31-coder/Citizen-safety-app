import AsyncStorage from "@react-native-async-storage/async-storage";

export interface TrailPoint {
  latitude: number;
  longitude: number;
  accuracy?: number | null;
  timestamp: string;
}

type TrailListener = (trail: TrailPoint[]) => void;

const TRAIL_STORAGE_KEY = "CITIZEN_SAFETY_LOCATION_TRAIL_V1";
const MIN_STEP_METERS = 8; // Ignore sub-8m GPS drift jitter
const MAX_TRAIL_POINTS = 500;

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

/**
 * Total travelled distance in kilometers across ordered GPS trail points.
 */
export function calculateTrailDistanceKm(points: TrailPoint[]): number {
  if (!Array.isArray(points) || points.length < 2) return 0;
  let totalMeters = 0;
  for (let i = 1; i < points.length; i++) {
    totalMeters += haversineMeters(
      points[i - 1].latitude,
      points[i - 1].longitude,
      points[i].latitude,
      points[i].longitude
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
      this.getTrail().then((list) => listener(list));
    }
    return () => {
      this.listeners.delete(listener);
    };
  }

  public async getTrail(): Promise<TrailPoint[]> {
    if (this.loaded) return [...this.trail];
    try {
      const raw = await AsyncStorage.getItem(TRAIL_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          this.trail = parsed;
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
    if (
      typeof input.latitude !== "number" ||
      typeof input.longitude !== "number" ||
      isNaN(input.latitude) ||
      isNaN(input.longitude)
    ) {
      return [...this.trail];
    }

    await this.getTrail();

    const last = this.trail[this.trail.length - 1];
    if (last) {
      const dist = haversineMeters(
        last.latitude,
        last.longitude,
        input.latitude,
        input.longitude
      );
      if (dist < MIN_STEP_METERS) {
        return [...this.trail];
      }
    }

    const nextPoint: TrailPoint = {
      latitude: input.latitude,
      longitude: input.longitude,
      accuracy: input.accuracy ?? null,
      timestamp: input.timestamp || new Date().toISOString(),
    };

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
