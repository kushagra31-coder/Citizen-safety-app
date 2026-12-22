import React, { useEffect, useRef, useState } from "react";
import {
  Alert,
  Modal,
  Platform,
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import { Ionicons } from "@expo/vector-icons";
import { buildGuardianTrackUrl } from "../config/app-config";
import { isValidCoordinate } from "../services/location-trail";
import { Colors, FontFamily, Radii, Spacing, TouchTarget } from "../theme/tokens";

interface EvidenceRecorderModalProps {
  visible: boolean;
  onClose: () => void;
  incidentId?: string;
  latitude?: number | null;
  longitude?: number | null;
}

export const EvidenceRecorderModal: React.FC<EvidenceRecorderModalProps> = ({
  visible,
  onClose,
  incidentId,
  latitude,
  longitude,
}) => {
  const [permission, requestPermission] = useCameraPermissions();
  const [facing, setFacing] = useState<"front" | "back">("back");
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [torch, setTorch] = useState(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const hasCoords = isValidCoordinate(latitude, longitude);

  useEffect(() => {
    if (visible && isRecording) {
      timerRef.current = setInterval(() => {
        setRecordSeconds((prev) => prev + 1);
      }, 1000);
    } else if (timerRef.current) {
      clearInterval(timerRef.current);
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [visible, isRecording]);

  const toggleRecording = () => {
    if (!isRecording) {
      setIsRecording(true);
      setRecordSeconds(0);
    } else {
      setIsRecording(false);
      Alert.alert(
        "Session preview stopped",
        `Preview timer ran ${recordSeconds}s. Note: persistent encrypted video file upload is not yet implemented in this build.`
      );
    }
  };

  const handleShareLiveEvidence = async () => {
    const trackUrl = buildGuardianTrackUrl(incidentId);
    const locLine = hasCoords
      ? `Location: https://maps.google.com/?q=${latitude},${longitude}`
      : "Location: GPS unavailable";
    const trackLine = trackUrl ? `\nTracking: ${trackUrl}` : "";
    const shareMessage = `Citizen Safety Emergency Update\n${locLine}${trackLine}\nTime: ${new Date().toLocaleTimeString()}`;

    try {
      if (Platform.OS === "web" && typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(shareMessage);
        Alert.alert("Copied", "Emergency location message copied to clipboard.");
      } else {
        await Share.share({ title: "Emergency location update", message: shareMessage });
      }
    } catch (err: any) {
      Alert.alert("Share failed", err?.message || "Unable to open share sheet.");
    }
  };

  const formatTimer = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={styles.container}>
        <View style={styles.headerBar}>
          <View style={[styles.recBadge, isRecording ? styles.recBadgeActive : styles.recBadgeIdle]}>
            <View style={[styles.recDot, isRecording ? styles.recDotActive : styles.recDotIdle]} />
            <Text style={styles.recText}>
              {isRecording ? `REC ${formatTimer(recordSeconds)}` : "Standby"}
            </Text>
          </View>

          <TouchableOpacity
            onPress={onClose}
            style={styles.closeBtn}
            accessibilityRole="button"
            accessibilityLabel="Close camera preview"
          >
            <Ionicons name="close" size={20} color={Colors.textPrimary} />
            <Text style={styles.closeBtnText}>Close</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.viewfinderContainer}>
          {permission?.granted ? (
            <CameraView
              style={StyleSheet.absoluteFillObject}
              facing={facing}
              enableTorch={torch}
            />
          ) : (
            <View style={styles.permissionBox}>
              <Ionicons name="videocam-outline" size={44} color={Colors.primary} />
              <Text style={styles.permTitle}>Camera permission required</Text>
              <Text style={styles.permSub}>
                Grant camera access to open the emergency viewfinder.
              </Text>
              <TouchableOpacity
                onPress={requestPermission}
                style={styles.grantBtn}
                accessibilityRole="button"
                accessibilityLabel="Grant camera access"
              >
                <Text style={styles.grantBtnText}>Grant camera access</Text>
              </TouchableOpacity>
            </View>
          )}

          <View style={styles.watermarkOverlay}>
            <Text style={styles.watermarkTitle}>Citizen Safety viewfinder</Text>
            <Text style={styles.watermarkGPS}>
              {hasCoords
                ? `${(latitude as number).toFixed(5)}, ${(longitude as number).toFixed(5)}`
                : "GPS acquiring..."}
            </Text>
            <Text style={styles.watermarkMeta}>
              {new Date().toLocaleTimeString()} • {incidentId ? incidentId.slice(0, 8) : "no active incident"}
            </Text>
          </View>
        </View>

        <View style={styles.controlsBar}>
          <TouchableOpacity
            onPress={() => setFacing((f) => (f === "back" ? "front" : "back"))}
            style={styles.iconBtn}
            accessibilityRole="button"
            accessibilityLabel="Flip camera"
          >
            <Ionicons name="camera-reverse-outline" size={22} color={Colors.textPrimary} />
            <Text style={styles.iconBtnSub}>Flip</Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => setTorch((t) => !t)}
            style={[styles.iconBtn, torch && styles.iconBtnActive]}
            accessibilityRole="button"
            accessibilityLabel="Toggle flashlight"
          >
            <Ionicons name={torch ? "flashlight" : "flashlight-outline"} size={22} color={Colors.textPrimary} />
            <Text style={styles.iconBtnSub}>Torch</Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={toggleRecording}
            style={[styles.recordBtn, isRecording ? styles.recordBtnActive : styles.recordBtnIdle]}
            accessibilityRole="button"
            accessibilityLabel={isRecording ? "Stop preview timer" : "Start preview timer"}
          >
            <View style={isRecording ? styles.recordSquare : styles.recordCircle} />
          </TouchableOpacity>

          <TouchableOpacity
            onPress={handleShareLiveEvidence}
            style={styles.iconBtn}
            accessibilityRole="button"
            accessibilityLabel="Share live location"
          >
            <Ionicons name="share-outline" size={22} color={Colors.textPrimary} />
            <Text style={styles.iconBtnSub}>Share</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.footerNote}>
          <Text style={styles.footerNoteText}>
            Preview mode: local encrypted file recording/upload is not yet active in this build.
          </Text>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  headerBar: {
    paddingTop: 50,
    paddingHorizontal: Spacing.lg,
    paddingBottom: Spacing.md,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: Colors.surfaceMuted,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  recBadge: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.xs,
    borderRadius: Radii.pill,
    gap: Spacing.xs,
  },
  recBadgeActive: {
    backgroundColor: Colors.emergencySoft,
    borderWidth: 1,
    borderColor: Colors.emergencyBorder,
  },
  recBadgeIdle: { backgroundColor: Colors.surface },
  recDot: { width: 10, height: 10, borderRadius: 5 },
  recDotActive: { backgroundColor: Colors.emergency },
  recDotIdle: { backgroundColor: Colors.textSecondary },
  recText: { color: Colors.textPrimary, fontSize: 12, fontWeight: "700" },
  closeBtn: {
    minHeight: TouchTarget.min,
    paddingHorizontal: Spacing.md,
    borderRadius: Radii.control,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.xs,
  },
  closeBtnText: { color: Colors.textPrimary, fontSize: 13, fontWeight: "700" },
  viewfinderContainer: {
    flex: 1,
    backgroundColor: Colors.backgroundDeep,
    justifyContent: "center",
    alignItems: "center",
  },
  permissionBox: { alignItems: "center", padding: Spacing.xl, gap: Spacing.md, maxWidth: 320 },
  permTitle: {
    color: Colors.textPrimary,
    fontSize: 18,
    fontWeight: "700",
    textAlign: "center",
    fontFamily: FontFamily.heading,
  },
  permSub: { color: Colors.textSecondary, fontSize: 13, textAlign: "center" },
  grantBtn: {
    minHeight: TouchTarget.min,
    backgroundColor: Colors.primary,
    paddingHorizontal: Spacing.xl,
    borderRadius: Radii.control,
    justifyContent: "center",
  },
  grantBtnText: { color: Colors.textOnPrimary, fontWeight: "700", fontSize: 14 },
  watermarkOverlay: {
    position: "absolute",
    bottom: Spacing.lg,
    left: Spacing.lg,
    right: Spacing.lg,
    backgroundColor: Colors.scrim,
    padding: Spacing.md,
    borderRadius: Radii.control,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  watermarkTitle: { color: Colors.primary, fontSize: 11, fontWeight: "700" },
  watermarkGPS: {
    color: Colors.textPrimary,
    fontSize: 13,
    fontWeight: "700",
    fontFamily: FontFamily.mono,
    marginTop: 2,
  },
  watermarkMeta: { color: Colors.textSecondary, fontSize: 11, marginTop: 2 },
  controlsBar: {
    flexDirection: "row",
    justifyContent: "space-around",
    alignItems: "center",
    paddingVertical: Spacing.xl,
    paddingHorizontal: Spacing.lg,
    backgroundColor: Colors.surfaceMuted,
    borderTopWidth: 1,
    borderTopColor: Colors.border,
  },
  iconBtn: {
    alignItems: "center",
    justifyContent: "center",
    width: 60,
    height: 60,
    borderRadius: Radii.pill,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  iconBtnActive: { backgroundColor: Colors.primarySoft, borderColor: Colors.primary },
  iconBtnSub: { color: Colors.textSecondary, fontSize: 10, fontWeight: "700", marginTop: 2 },
  recordBtn: {
    width: 72,
    height: 72,
    borderRadius: 36,
    borderWidth: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  recordBtnIdle: { borderColor: Colors.primary, backgroundColor: Colors.primarySoft },
  recordBtnActive: { borderColor: Colors.emergency, backgroundColor: Colors.emergencySoft },
  recordCircle: { width: 50, height: 50, borderRadius: 25, backgroundColor: Colors.emergency },
  recordSquare: { width: 28, height: 28, borderRadius: 6, backgroundColor: Colors.emergency },
  footerNote: {
    paddingHorizontal: Spacing.lg,
    paddingBottom: Spacing.xl,
    backgroundColor: Colors.surfaceMuted,
    alignItems: "center",
  },
  footerNoteText: { color: Colors.textSecondary, fontSize: 11, textAlign: "center" },
});
