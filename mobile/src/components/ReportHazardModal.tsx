import React, { useState } from "react";
import {
  Alert,
  Modal,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Colors, FontFamily, Radii, Spacing, TouchTarget } from "../theme/tokens";
import { safetyRadarService, SafetyHazardReport } from "../services/safety-radar";
import { isValidCoordinate } from "../services/location-trail";
import { validateSafeText } from "../utils/validation";

interface ReportHazardModalProps {
  visible: boolean;
  onClose: () => void;
  latitude?: number | null;
  longitude?: number | null;
  onHazardReported: (hazard: SafetyHazardReport) => void;
}

const HAZARD_TYPES: Array<{
  type: SafetyHazardReport["type"];
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  severity: SafetyHazardReport["severity"];
}> = [
  { type: "DARK_STREET", label: "Broken lighting", icon: "bulb-outline", severity: "HIGH" },
  { type: "HARASSMENT", label: "Harassment / loitering", icon: "warning-outline", severity: "HIGH" },
  { type: "POLICE_BOOTH", label: "Police checkpoint", icon: "shield-outline", severity: "SAFE" },
  { type: "SAFE_HAVEN", label: "24/7 safe haven", icon: "medkit-outline", severity: "SAFE" },
  { type: "SUSPICIOUS_ACTIVITY", label: "Deserted area", icon: "eye-off-outline", severity: "MEDIUM" },
];

export const ReportHazardModal: React.FC<ReportHazardModalProps> = ({
  visible,
  onClose,
  latitude,
  longitude,
  onHazardReported,
}) => {
  const [selectedType, setSelectedType] = useState<SafetyHazardReport["type"]>("DARK_STREET");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");

  const hasValidGps = isValidCoordinate(latitude, longitude);

  const handleSubmit = async () => {
    if (!hasValidGps) {
      Alert.alert(
        "Location required",
        "Waiting for a real GPS fix before pinning a zone. Never submits fallback coordinates."
      );
      return;
    }

    const activeMeta = HAZARD_TYPES.find((t) => t.type === selectedType);
    const titleCheck = validateSafeText(
      title || activeMeta?.label || "Safety observation",
      "Title",
      { minLen: 2, maxLen: 120 }
    );
    if (!titleCheck.valid) {
      Alert.alert("Invalid title", titleCheck.error || "Enter a valid observation title.");
      return;
    }
    const descCheck = validateSafeText(
      description || `Reported at GPS fix (${(latitude as number).toFixed(4)}, ${(longitude as number).toFixed(4)})`,
      "Description",
      { minLen: 2, maxLen: 400 }
    );
    if (!descCheck.valid) {
      Alert.alert("Invalid description", descCheck.error || "Enter a valid description.");
      return;
    }

    const newHazard = await safetyRadarService.addCommunityHazard({
      type: selectedType,
      title: titleCheck.normalized,
      description: descCheck.normalized,
      latitude: latitude as number,
      longitude: longitude as number,
      severity: activeMeta?.severity || "MEDIUM",
    });

    onHazardReported(newHazard);
    Alert.alert("Report pinned", "Your community safety observation was saved.");
    setTitle("");
    setDescription("");
    onClose();
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <View style={styles.header}>
            <Ionicons name="location-outline" size={24} color={Colors.primary} />
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>Pin safety observation</Text>
              <Text style={styles.sub}>
                {hasValidGps
                  ? "Uses your current verified GPS location"
                  : "Acquiring GPS fix — submit disabled until ready"}
              </Text>
            </View>
          </View>

          <Text style={styles.sectionLabel}>Category</Text>
          <View style={styles.typeGrid}>
            {HAZARD_TYPES.map((item) => {
              const isSelected = selectedType === item.type;
              return (
                <TouchableOpacity
                  key={item.type}
                  onPress={() => setSelectedType(item.type)}
                  style={[styles.typePill, isSelected && styles.typePillSelected]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isSelected }}
                  accessibilityLabel={item.label}
                >
                  <Ionicons
                    name={item.icon}
                    size={16}
                    color={isSelected ? Colors.textOnPrimary : Colors.textSecondary}
                  />
                  <Text style={[styles.pillText, isSelected && styles.pillTextSelected]}>
                    {item.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <Text style={styles.sectionLabel}>Title (optional)</Text>
          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="e.g. Unlit corner near bus stop"
            placeholderTextColor={Colors.textSecondary}
            style={styles.input}
          />

          <Text style={styles.sectionLabel}>Details</Text>
          <TextInput
            value={description}
            onChangeText={setDescription}
            placeholder="e.g. Streetlight out for 100m after dusk"
            placeholderTextColor={Colors.textSecondary}
            multiline
            numberOfLines={3}
            style={[styles.input, styles.textArea]}
          />

          <View style={styles.btnRow}>
            <TouchableOpacity
              onPress={onClose}
              style={styles.cancelBtn}
              accessibilityRole="button"
              accessibilityLabel="Cancel pinning observation"
            >
              <Text style={styles.cancelBtnText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={handleSubmit}
              disabled={!hasValidGps}
              style={[styles.submitBtn, !hasValidGps && styles.submitBtnDisabled]}
              accessibilityRole="button"
              accessibilityLabel="Pin observation to map"
            >
              <Text style={styles.submitBtnText}>Pin to map</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: Colors.overlay,
    justifyContent: "center",
    alignItems: "center",
    padding: Spacing.lg,
  },
  card: {
    width: "100%",
    maxWidth: 390,
    backgroundColor: Colors.surfaceMuted,
    borderRadius: Radii.modal,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: Spacing.lg,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.md,
    marginBottom: Spacing.md,
  },
  title: { color: Colors.textPrimary, fontSize: 18, fontWeight: "700", fontFamily: FontFamily.heading },
  sub: { color: Colors.textSecondary, fontSize: 12, marginTop: 2 },
  sectionLabel: {
    color: Colors.textSecondary,
    fontSize: 12,
    fontWeight: "700",
    marginBottom: Spacing.xs,
    marginTop: Spacing.sm,
  },
  typeGrid: { flexDirection: "row", flexWrap: "wrap", gap: Spacing.sm, marginBottom: Spacing.sm },
  typePill: {
    minHeight: TouchTarget.min,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: Colors.backgroundDeep,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: Spacing.md,
    borderRadius: Radii.control,
    gap: Spacing.xs,
  },
  typePillSelected: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  pillText: { color: Colors.textPrimary, fontSize: 12, fontWeight: "600" },
  pillTextSelected: { color: Colors.textOnPrimary, fontWeight: "700" },
  input: {
    backgroundColor: Colors.backgroundDeep,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: Radii.control,
    padding: Spacing.md,
    minHeight: TouchTarget.min,
    color: Colors.textPrimary,
    fontSize: 14,
  },
  textArea: { height: 84, textAlignVertical: "top" },
  btnRow: { flexDirection: "row", gap: Spacing.sm, marginTop: Spacing.lg },
  cancelBtn: {
    flex: 1,
    minHeight: TouchTarget.min,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: Radii.control,
    alignItems: "center",
    justifyContent: "center",
  },
  cancelBtnText: { color: Colors.textPrimary, fontWeight: "700", fontSize: 14 },
  submitBtn: {
    flex: 2,
    minHeight: TouchTarget.min,
    backgroundColor: Colors.primary,
    borderRadius: Radii.control,
    alignItems: "center",
    justifyContent: "center",
  },
  submitBtnDisabled: { opacity: 0.45 },
  submitBtnText: { color: Colors.textOnPrimary, fontWeight: "800", fontSize: 14 },
});
