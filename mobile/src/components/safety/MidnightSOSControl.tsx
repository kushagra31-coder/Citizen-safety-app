import React, { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { EMERGENCY_DIAL_NUMBER } from "../../config/app-config";
import { Colors, FontFamily, Radii, Spacing, TouchTarget } from "../../theme/tokens";

export type SosControlState = "idle" | "arming" | "broadcast" | "acknowledged";

interface MidnightSOSControlProps {
  sosState: SosControlState;
  stateTimestamp?: string;
  stateDetail?: string;
  holdDurationMs?: number;
  blockedReason?: string;
  onAddContactPress?: () => void;
  isDemoSession?: boolean;
  onUseDemoContactPress?: () => void;
  onArmCountdown: (source: "manual") => void;
  onCancelArm?: () => void;
  onResolve?: () => void;
}

const STATE_META: Record<
  SosControlState,
  { icon: keyof typeof Ionicons.glyphMap; title: string; defaultDetail: string }
> = {
  idle: {
    icon: "shield-outline",
    title: "SOS ready",
    defaultDetail: "Hold 1.5s or tap the alternative button to arm a 3s countdown.",
  },
  arming: {
    icon: "timer-outline",
    title: "Arming SOS alert",
    defaultDetail: "Release early or tap Cancel to stop before sending.",
  },
  broadcast: {
    icon: "warning",
    title: "SOS broadcast active",
    defaultDetail: "Emergency alert sent. Keep your phone accessible.",
  },
  acknowledged: {
    icon: "checkmark-circle",
    title: "Guardian acknowledged",
    defaultDetail: "A trusted guardian has confirmed seeing your SOS alert.",
  },
};

export const MidnightSOSControl: React.FC<MidnightSOSControlProps> = ({
  sosState,
  stateTimestamp,
  stateDetail,
  holdDurationMs = 1500,
  blockedReason,
  onAddContactPress,
  isDemoSession = false,
  onUseDemoContactPress,
  onArmCountdown,
  onCancelArm,
  onResolve,
}) => {
  const [holding, setHolding] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);
  const progress = useSharedValue(0);
  const scale = useSharedValue(1);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const firedRef = useRef(false);

  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (active) setReduceMotion(Boolean(enabled));
      })
      .catch(() => { });
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", (enabled) => {
      setReduceMotion(Boolean(enabled));
    });
    return () => {
      active = false;
      sub.remove();
      if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
    };
  }, []);

  const startHold = () => {
    if (blockedReason || sosState === "broadcast" || sosState === "acknowledged") return;
    firedRef.current = false;
    setHolding(true);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

    progress.value = withTiming(1, {
      duration: holdDurationMs,
      easing: Easing.linear,
    });
    scale.value = reduceMotion ? 1 : withTiming(0.96, { duration: 100 });

    holdTimerRef.current = setTimeout(() => {
      firedRef.current = true;
      setHolding(false);
      progress.value = 0;
      scale.value = 1;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      onArmCountdown("manual");
    }, holdDurationMs);
  };

  const cancelHold = () => {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (firedRef.current) return;
    setHolding(false);
    progress.value = withTiming(0, { duration: reduceMotion ? 0 : 180 });
    scale.value = withTiming(1, { duration: reduceMotion ? 0 : 120 });
    onCancelArm?.();
  };

  const buttonAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const progressAnimatedStyle = useAnimatedStyle(() => ({
    width: `${Math.round(progress.value * 100)}%`,
  }));

  const isEmergencyActive = sosState === "broadcast" || sosState === "acknowledged";
  const isBlocked = Boolean(blockedReason) && !isEmergencyActive;
  const effectiveState: SosControlState = holding ? "arming" : sosState;
  const meta = STATE_META[effectiveState];
  const timestampText = stateTimestamp
    ? `Updated ${new Date(stateTimestamp).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })}`
    : null;

  return (
    <View style={styles.container}>
      {/* Explicit text + icon + timestamp state banner (never color alone) */}
      <View
        style={[
          styles.stateHeader,
          effectiveState === "broadcast" && styles.stateHeaderEmergency,
          effectiveState === "acknowledged" && styles.stateHeaderAck,
          (effectiveState === "arming" || isBlocked) && styles.stateHeaderArming,
        ]}
        accessibilityLiveRegion="polite"
      >
        <Ionicons
          name={isBlocked ? "person-add-outline" : meta.icon}
          size={18}
          color={
            effectiveState === "broadcast"
              ? Colors.emergency
              : effectiveState === "arming" || isBlocked
                ? Colors.warning
                : Colors.primary
          }
        />
        <View style={styles.stateTextWrap}>
          <Text style={styles.stateTitle}>
            {isBlocked ? "Add an emergency contact first" : meta.title}
          </Text>
          <Text style={styles.stateSub}>
            {isBlocked
              ? blockedReason
              : `${stateDetail || meta.defaultDetail}${timestampText ? ` (${timestampText})` : ""}`}
          </Text>
        </View>
      </View>

      {isBlocked ? (
        <View style={styles.blockedCard}>
          <View style={styles.blockedHeader}>
            <Ionicons name="shield-outline" size={26} color={Colors.warning} />
            <Text style={styles.blockedTitle}>SOS requires a consented contact</Text>
          </View>
          <Text style={styles.blockedBody}>
            Add at least one consented guardian contact before arming SOS so alerts never fail with zero recipients. Calling 112 below remains available anytime.
          </Text>
          {onAddContactPress ? (
            <TouchableOpacity
              onPress={onAddContactPress}
              activeOpacity={0.82}
              style={styles.addContactBtn}
              accessibilityRole="button"
              accessibilityLabel="Add an emergency contact first"
            >
              <Ionicons name="person-add-outline" size={20} color={Colors.textOnPrimary} />
              <Text style={styles.addContactBtnText}>Add emergency contact</Text>
            </TouchableOpacity>
          ) : null}
          {isDemoSession && onUseDemoContactPress ? (
            <TouchableOpacity
              onPress={onUseDemoContactPress}
              activeOpacity={0.82}
              style={styles.demoContactBtn}
              accessibilityRole="button"
              accessibilityLabel="Use fake demo contact 00000-00000 that cannot dial"
            >
              <Ionicons name="flask-outline" size={18} color={Colors.warning} />
              <Text style={styles.demoContactBtnText}>
                Use demo contact (00000-00000, cannot dial)
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : !isEmergencyActive ? (
        <View style={styles.centerStage}>
          <View style={styles.outerRing}>
            <Animated.View style={buttonAnimatedStyle}>
              <Pressable
                onPressIn={startHold}
                onPressOut={cancelHold}
                style={({ pressed }) => [
                  styles.sosButton,
                  (pressed || holding) && styles.sosButtonPressed,
                ]}
                accessibilityRole="button"
                accessibilityLabel="Hold 1.5 seconds to activate emergency SOS"
                accessibilityHint="Starts a 3-second cancellable countdown before alerting guardians"
              >
                <Animated.View style={[styles.holdFill, progressAnimatedStyle]} />
                <View style={styles.sosContent}>
                  <Ionicons name="warning" size={28} color={Colors.textOnEmergency} />
                  <Text style={styles.sosTitle}>SOS</Text>
                  <Text style={styles.sosSub}>
                    {holding ? "Keep holding" : "Hold 1.5s for SOS"}
                  </Text>
                </View>
              </Pressable>
            </Animated.View>
          </View>

          <View style={styles.altRow}>
            <TouchableOpacity
              onPress={() => onArmCountdown("manual")}
              activeOpacity={0.82}
              style={styles.tapAltBtn}
              accessibilityRole="button"
              accessibilityLabel="Tap to arm SOS countdown without holding"
            >
              <Ionicons name="radio-button-on-outline" size={18} color={Colors.emergency} />
              <Text style={styles.tapAltText}>Tap for SOS countdown</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : (
        onResolve && (
          <TouchableOpacity
            onPress={onResolve}
            activeOpacity={0.82}
            style={styles.resolveBtn}
            accessibilityRole="button"
            accessibilityLabel="Mark yourself safe and resolve SOS"
          >
            <Ionicons name="checkmark-done-outline" size={20} color={Colors.textOnPrimary} />
            <Text style={styles.resolveBtnText}>I am safe — end SOS</Text>
          </TouchableOpacity>
        )
      )}

      {/* 112 always stays an explicit one-tap dialer shortcut (never hidden behind hold) */}
      <TouchableOpacity
        onPress={() => void Linking.openURL(`tel:${EMERGENCY_DIAL_NUMBER}`)}
        activeOpacity={0.82}
        style={styles.call112Btn}
        accessibilityRole="button"
        accessibilityLabel="Call 112 emergency services. Opens phone dialer"
      >
        <Ionicons name="call" size={20} color={Colors.textOnEmergency} />
        <Text style={styles.call112Text}>Call 112 (opens dialer)</Text>
      </TouchableOpacity>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    width: "100%",
    gap: Spacing.md,
  },
  stateHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radii.card,
    backgroundColor: Colors.surfaceMuted,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  stateHeaderArming: {
    backgroundColor: Colors.warningSoft,
    borderColor: Colors.warningBorder,
  },
  stateHeaderEmergency: {
    backgroundColor: Colors.emergencySoft,
    borderColor: Colors.emergencyBorder,
  },
  stateHeaderAck: {
    backgroundColor: Colors.primarySoft,
    borderColor: Colors.primaryBorder,
  },
  stateTextWrap: {
    flex: 1,
  },
  stateTitle: {
    color: Colors.textPrimary,
    fontSize: 15,
    fontWeight: "700",
    fontFamily: FontFamily.heading,
  },
  stateSub: {
    color: Colors.textSecondary,
    fontSize: 12,
    lineHeight: 17,
    marginTop: 2,
    fontFamily: FontFamily.body,
  },
  centerStage: {
    alignItems: "center",
    gap: Spacing.md,
    paddingVertical: Spacing.xs,
  },
  outerRing: {
    width: 204,
    height: 204,
    borderRadius: 102,
    backgroundColor: Colors.emergencySoft,
    borderWidth: 2,
    borderColor: Colors.emergencyBorder,
    alignItems: "center",
    justifyContent: "center",
  },
  sosButton: {
    width: 178,
    height: 178,
    borderRadius: 89,
    backgroundColor: Colors.emergency,
    borderWidth: 2,
    borderColor: Colors.emergencyBorder,
    borderBottomWidth: 6,
    borderBottomColor: Colors.emergencyDeep,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  sosButtonPressed: {
    borderBottomWidth: 2,
    marginTop: 4,
  },
  holdFill: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    backgroundColor: Colors.emergencyDeep,
  },
  sosContent: {
    alignItems: "center",
    justifyContent: "center",
    zIndex: 2,
  },
  sosTitle: {
    color: Colors.textOnEmergency,
    fontSize: 38,
    fontWeight: "900",
    letterSpacing: 3,
    fontFamily: FontFamily.heading,
  },
  sosSub: {
    color: Colors.textOnEmergency,
    fontSize: 12,
    fontWeight: "700",
    marginTop: 2,
    fontFamily: FontFamily.body,
  },
  altRow: {
    width: "100%",
  },
  tapAltBtn: {
    minHeight: TouchTarget.min,
    borderRadius: Radii.control,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.emergencyBorder,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: Spacing.sm,
    paddingHorizontal: Spacing.lg,
  },
  tapAltText: {
    color: Colors.textPrimary,
    fontSize: 14,
    fontWeight: "700",
    fontFamily: FontFamily.body,
  },
  resolveBtn: {
    minHeight: TouchTarget.large,
    borderRadius: Radii.control,
    backgroundColor: Colors.primary,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: Spacing.sm,
    paddingHorizontal: Spacing.lg,
  },
  resolveBtnText: {
    color: Colors.textOnPrimary,
    fontSize: 15,
    fontWeight: "800",
    fontFamily: FontFamily.heading,
  },
  call112Btn: {
    minHeight: TouchTarget.min,
    borderRadius: Radii.control,
    backgroundColor: Colors.emergencyDeep,
    borderWidth: 1,
    borderColor: Colors.emergency,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: Spacing.sm,
    paddingHorizontal: Spacing.lg,
  },
  call112Text: {
    color: Colors.textOnEmergency,
    fontSize: 14,
    fontWeight: "800",
    fontFamily: FontFamily.heading,
  },
  blockedCard: {
    backgroundColor: Colors.surfaceMuted,
    borderWidth: 1,
    borderColor: Colors.warningBorder,
    borderRadius: Radii.panel,
    padding: Spacing.lg,
    gap: Spacing.md,
  },
  blockedHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.sm,
  },
  blockedTitle: {
    flex: 1,
    color: Colors.textPrimary,
    fontSize: 16,
    fontWeight: "800",
    fontFamily: FontFamily.heading,
  },
  blockedBody: {
    color: Colors.textSecondary,
    fontSize: 13,
    lineHeight: 19,
    fontFamily: FontFamily.body,
  },
  addContactBtn: {
    minHeight: TouchTarget.large,
    borderRadius: Radii.control,
    backgroundColor: Colors.primary,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: Spacing.sm,
    paddingHorizontal: Spacing.lg,
  },
  addContactBtnText: {
    color: Colors.textOnPrimary,
    fontSize: 15,
    fontWeight: "800",
    fontFamily: FontFamily.heading,
  },
  demoContactBtn: {
    minHeight: TouchTarget.min,
    borderRadius: Radii.control,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.warningBorder,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: Spacing.xs,
    paddingHorizontal: Spacing.md,
  },
  demoContactBtnText: {
    color: Colors.warning,
    fontSize: 13,
    fontWeight: "700",
    fontFamily: FontFamily.body,
  },
});

