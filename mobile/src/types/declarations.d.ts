// Ambient module declarations for Expo SDK modules when full native types are omitted from root workspace
declare module 'expo-location' {
  export enum Accuracy {
    Lowest = 1,
    Low = 2,
    Balanced = 3,
    High = 4,
    Highest = 5,
    BestForNavigation = 6
  }
  export interface LocationObject {
    coords: {
      latitude: number;
      longitude: number;
      accuracy?: number | null;
      altitude?: number | null;
      heading?: number | null;
      speed?: number | null;
    };
    timestamp: number;
  }
  export interface LocationPermissionResponse {
    status: string;
    canAskAgain?: boolean;
    granted?: boolean;
  }
  export interface LocationSubscription {
    remove(): void;
  }
  export function hasServicesEnabledAsync(): Promise<boolean>;
  export function getForegroundPermissionsAsync(): Promise<LocationPermissionResponse>;
  export function requestForegroundPermissionsAsync(): Promise<LocationPermissionResponse>;
  export function getCurrentPositionAsync(options?: { accuracy?: Accuracy }): Promise<LocationObject>;
  export function getLastKnownPositionAsync(options?: { maxAge?: number; requiredAccuracy?: number }): Promise<LocationObject | null>;
  export function watchPositionAsync(
    options: { accuracy?: Accuracy; timeInterval?: number; distanceInterval?: number },
    callback: (location: LocationObject) => void
  ): Promise<LocationSubscription>;
  export interface LocationGeocodedAddress {
    city?: string | null;
    district?: string | null;
    subregion?: string | null;
    street?: string | null;
    region?: string | null;
    country?: string | null;
  }
  export function reverseGeocodeAsync(location: {
    latitude: number;
    longitude: number;
  }): Promise<LocationGeocodedAddress[]>;
}

declare module 'expo-av' {
  export namespace Audio {
    export class Sound {
      static createAsync(
        source: any,
        initialStatus?: any,
        onPlaybackStatusUpdate?: any,
        downloadFirst?: boolean
      ): Promise<{ sound: Sound; status: any }>;
      playAsync(): Promise<any>;
      stopAsync(): Promise<any>;
      unloadAsync(): Promise<any>;
      setIsLoopingAsync(isLooping: boolean): Promise<any>;
    }
    export interface RecordingStatus {
      isRecording: boolean;
      metering?: number;
      durationMillis?: number;
    }
    export type RecordingOptions = Record<string, any>;
    export const RecordingOptionsPresets: {
      HIGH_QUALITY: RecordingOptions;
      LOW_QUALITY: RecordingOptions;
    };
    export function requestPermissionsAsync(): Promise<{ status: string }>;
    export function setAudioModeAsync(mode: Record<string, any>): Promise<void>;
    export class Recording {
      static createAsync(
        options: RecordingOptions,
        onRecordingStatusUpdate?: (status: RecordingStatus) => void,
        updateIntervalMillis?: number
      ): Promise<{ recording: Recording; status: RecordingStatus }>;
      stopAndUnloadAsync(): Promise<any>;
      getURI(): string | null;
    }
  }
}

declare module 'expo-sensors' {
  export const Accelerometer: {
    isAvailableAsync(): Promise<boolean>;
    setUpdateInterval(intervalMs: number): void;
    addListener(listener: (data: { x: number; y: number; z: number }) => void): { remove: () => void };
  };
}

declare module 'expo-haptics' {
  export enum ImpactFeedbackStyle {
    Light = 'light',
    Medium = 'medium',
    Heavy = 'heavy'
  }
  export enum NotificationFeedbackType {
    Success = 'success',
    Warning = 'warning',
    Error = 'error'
  }
  export function impactAsync(style?: ImpactFeedbackStyle): Promise<void>;
  export function notificationAsync(type?: NotificationFeedbackType): Promise<void>;
}
