import { Platform } from "react-native";

/**
 * Midnight Shield (dark, default) & Calm Guardian (light) semantic tokens.
 * Authoritative source: repo root design.md §2 (v1.2).
 *
 * Typography decision: using platform system sans-serif stack rather than bundling
 * external font binaries so SOS screens render immediately with zero layout shift
 * and zero added dependencies.
 */
export interface ThemePalette {
  background: string;
  backgroundDeep: string;
  surface: string;
  surfaceMuted: string;
  textPrimary: string;
  textSecondary: string;
  textOnPrimary: string;
  textOnEmergency: string;
  primary: string;
  primarySoft: string;
  primaryBorder: string;
  emergency: string;
  emergencyDeep: string;
  emergencySoft: string;
  emergencyBorder: string;
  warning: string;
  warningSoft: string;
  warningBorder: string;
  border: string;
  overlay: string;
  scrim: string;
  white: string;
}

export const MidnightShieldColors: ThemePalette = {
  background: "#101827",
  backgroundDeep: "#0B111C",
  surface: "#253650",
  surfaceMuted: "#1B2A3B",
  textPrimary: "#F1F5F9",
  textSecondary: "#B5C2D5",
  textOnPrimary: "#06211C",
  textOnEmergency: "#FFFFFF",
  primary: "#42D6BD",
  primarySoft: "rgba(66, 214, 189, 0.14)",
  primaryBorder: "rgba(66, 214, 189, 0.45)",
  emergency: "#FF5364",
  emergencyDeep: "#A61B2B",
  emergencySoft: "rgba(255, 83, 100, 0.16)",
  emergencyBorder: "rgba(255, 83, 100, 0.55)",
  warning: "#FBBF24",
  warningSoft: "rgba(251, 191, 36, 0.15)",
  warningBorder: "rgba(251, 191, 36, 0.50)",
  border: "#40536B",
  overlay: "rgba(11, 17, 28, 0.88)",
  scrim: "rgba(16, 24, 39, 0.92)",
  white: "#FFFFFF",
};

export const CalmGuardianColors: ThemePalette = {
  background: "#F7F9F8",
  backgroundDeep: "#EBF1EF",
  surface: "#FFFFFF",
  surfaceMuted: "#E4EFEC",
  textPrimary: "#142D3E",
  textSecondary: "#516674",
  textOnPrimary: "#FFFFFF",
  textOnEmergency: "#FFFFFF",
  primary: "#137C78",
  primarySoft: "rgba(19, 124, 120, 0.10)",
  primaryBorder: "rgba(19, 124, 120, 0.35)",
  emergency: "#D92D3A",
  emergencyDeep: "#9F1D28",
  emergencySoft: "rgba(217, 45, 58, 0.10)",
  emergencyBorder: "rgba(217, 45, 58, 0.45)",
  warning: "#B45309",
  warningSoft: "rgba(180, 83, 9, 0.10)",
  warningBorder: "rgba(180, 83, 9, 0.40)",
  border: "#DCE7E4",
  overlay: "rgba(20, 45, 62, 0.65)",
  scrim: "rgba(255, 255, 255, 0.92)",
  white: "#FFFFFF",
};

/** Calm Guardian light is the default active palette; Midnight Shield remains the dark-mode palette (design.md §2). */
export const Colors = CalmGuardianColors;

export const Spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const Radii = {
  control: 12,
  card: 16,
  panel: 20,
  modal: 24,
  pill: 999,
} as const;

export const TouchTarget = {
  min: 48,
  large: 56,
} as const;

export const FontFamily = {
  heading: Platform.select({ ios: "System", android: "sans-serif-medium", default: "System" }),
  body: Platform.select({ ios: "System", android: "sans-serif", default: "System" }),
  mono: Platform.select({ ios: "Courier", android: "monospace", default: "monospace" }),
} as const;

