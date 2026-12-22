import React, { useEffect, useState } from "react";
import {
  Alert,
  Modal,
  Platform,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { buildGuardianTrackUrl } from "../config/app-config";
import { Colors, FontFamily, Radii, Spacing, TouchTarget } from "../theme/tokens";
import {
  EmergencyContact,
  buildSOSBroadcastMessage,
  emergencyContactsService,
  maskPhoneNumber,
  sendSMSToPhones,
  sendWhatsAppToPhone,
} from "../services/emergency-contacts";
import { TrailPoint, calculateTrailDistanceKm } from "../services/location-trail";

interface LiveShareModalProps {
  visible: boolean;
  onClose: () => void;
  latitude?: number | null;
  longitude?: number | null;
  incidentId?: string;
  isSosActive?: boolean;
  locationTrail?: TrailPoint[];
}

export const LiveShareModal: React.FC<LiveShareModalProps> = ({
  visible,
  onClose,
  latitude,
  longitude,
  incidentId,
  isSosActive = false,
  locationTrail = [],
}) => {
  const [copied, setCopied] = useState(false);
  const [contacts, setContacts] = useState<EmergencyContact[]>([]);
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const [lastResult, setLastResult] = useState<string | null>(null);
  const [editingContactId, setEditingContactId] = useState<string | null>(null);
  const [addingContact, setAddingContact] = useState(false);
  const [editName, setEditName] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editRelation, setEditRelation] = useState("Emergency Contact");

  const hasCoords =
    typeof latitude === "number" &&
    typeof longitude === "number" &&
    !Number.isNaN(latitude) &&
    !Number.isNaN(longitude);

  const trackUrl = buildGuardianTrackUrl(incidentId);

  useEffect(() => {
    const unsubscribe = emergencyContactsService.subscribe(setContacts);
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (visible) {
      void emergencyContactsService.getContacts().then(setContacts);
      setLastResult(null);
    } else {
      setEditingContactId(null);
      setAddingContact(false);
    }
  }, [visible]);

  const trailDistanceKm = calculateTrailDistanceKm(locationTrail);
  const shareText = buildSOSBroadcastMessage({
    latitude: hasCoords ? latitude : undefined,
    longitude: hasCoords ? longitude : undefined,
    incidentId,
    isSosActive,
    locationTrail,
  });

  const handleSMSAll = async () => {
    const res = await sendSMSToPhones(
      contacts.map((c) => c.phone),
      shareText
    );
    setLastResult(res.summary);
  };

  const handleSMSContact = async (contact: EmergencyContact) => {
    const res = await sendSMSToPhones([contact.phone], shareText);
    setLastResult(res.summary);
  };

  const handleWhatsAppContact = async (contact: EmergencyContact) => {
    const res = await sendWhatsAppToPhone(contact.phone, shareText);
    setLastResult(res.reason);
  };

  const handleShareSheet = async () => {
    setCopied(true);
    try {
      if (Platform.OS === "web" && typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(trackUrl || shareText);
        setLastResult("Copied location message to clipboard.");
      } else {
        await Share.share({ message: shareText });
        setLastResult("Opened system share sheet.");
      }
    } catch (err: any) {
      setLastResult(err?.message || "Share failed.");
    }
    setTimeout(() => setCopied(false), 2000);
  };

  const toggleReveal = (id: string) => {
    setRevealedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const startInlineEdit = (c: EmergencyContact) => {
    setAddingContact(false);
    setEditingContactId(c.id);
    setEditName(c.name);
    setEditPhone(c.phone);
    setEditRelation(c.relation || "Emergency Contact");
  };

  const startInlineAdd = () => {
    setEditingContactId(null);
    setAddingContact(true);
    setEditName("");
    setEditPhone("");
    setEditRelation("Emergency Contact");
  };

  const saveInlineContact = async () => {
    try {
      if (editingContactId) {
        await emergencyContactsService.updateContact(editingContactId, {
          name: editName,
          phone: editPhone,
          relation: editRelation || "Emergency Contact",
        });
        setEditingContactId(null);
      } else if (addingContact) {
        await emergencyContactsService.addContact({
          name: editName,
          phone: editPhone,
          relation: editRelation || "Emergency Contact",
        });
        setAddingContact(false);
      }
    } catch (err: any) {
      Alert.alert("Invalid contact", err?.message || "Enter a valid name and phone number.");
    }
  };

  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <View style={styles.headerRow}>
            <View style={styles.headerLeft}>
              <Ionicons
                name={isSosActive ? "warning" : "share-social-outline"}
                size={24}
                color={isSosActive ? Colors.emergency : Colors.primary}
              />
              <View style={{ flex: 1 }}>
                <Text style={styles.title}>
                  {isSosActive ? "Share SOS location" : "Send location and trace"}
                </Text>
                <Text style={styles.sub}>
                  {trackUrl
                    ? "Includes verified tracking link and Google Maps"
                    : "Sends coordinates and Google Maps link"}
                </Text>
              </View>
            </View>
            <TouchableOpacity
              onPress={onClose}
              style={styles.closeBtn}
              accessibilityRole="button"
              accessibilityLabel="Close share location dialog"
            >
              <Ionicons name="close" size={22} color={Colors.textPrimary} />
            </TouchableOpacity>
          </View>

          <ScrollView style={{ maxHeight: 480 }} showsVerticalScrollIndicator={false}>
            <View style={styles.statsRow}>
              <View style={styles.statItem}>
                <Text style={styles.statLabel}>Location</Text>
                <Text style={styles.statVal}>
                  {hasCoords ? "GPS ready" : "Acquiring"}
                </Text>
              </View>
              <View style={styles.statItem}>
                <Text style={styles.statLabel}>Filtered trace</Text>
                <Text style={[styles.statVal, { color: Colors.primary }]}>
                  {trailDistanceKm.toFixed(2)} km ({locationTrail.length})
                </Text>
              </View>
              <View style={styles.statItem}>
                <Text style={styles.statLabel}>Contacts</Text>
                <Text style={styles.statVal}>{contacts.length}</Text>
              </View>
            </View>

            {lastResult ? (
              <View style={styles.resultBanner}>
                <Ionicons name="information-circle-outline" size={16} color={Colors.warning} />
                <Text style={styles.resultText}>{lastResult}</Text>
              </View>
            ) : null}

            <View style={styles.btnRow}>
              <TouchableOpacity
                onPress={handleSMSAll}
                style={[styles.actionBtn, styles.primaryAction]}
                accessibilityRole="button"
                accessibilityLabel="Send SMS to all saved contacts"
              >
                <Ionicons name="chatbox-outline" size={18} color={Colors.textOnPrimary} />
                <Text style={styles.primaryActionText}>SMS all ({contacts.length})</Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={handleShareSheet}
                style={styles.actionBtn}
                accessibilityRole="button"
                accessibilityLabel="Share location via another app"
              >
                <Ionicons name="share-outline" size={18} color={Colors.textPrimary} />
                <Text style={styles.actionText}>{copied ? "Shared" : "Share"}</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.contactsBox}>
              <View style={styles.contactsHeader}>
                <Text style={styles.contactsTitle}>Trusted contacts</Text>
                <TouchableOpacity
                  onPress={startInlineAdd}
                  style={styles.addBtn}
                  accessibilityRole="button"
                  accessibilityLabel="Add contact"
                >
                  <Ionicons name="add" size={16} color={Colors.primary} />
                  <Text style={styles.addText}>Add</Text>
                </TouchableOpacity>
              </View>

              {(addingContact || editingContactId) && (
                <View style={styles.editBox}>
                  <TextInput
                    style={styles.input}
                    value={editName}
                    onChangeText={setEditName}
                    placeholder="Contact name"
                    placeholderTextColor={Colors.textSecondary}
                  />
                  <TextInput
                    style={styles.input}
                    value={editPhone}
                    onChangeText={setEditPhone}
                    placeholder="Phone number"
                    placeholderTextColor={Colors.textSecondary}
                    keyboardType="phone-pad"
                  />
                  <TextInput
                    style={styles.input}
                    value={editRelation}
                    onChangeText={setEditRelation}
                    placeholder="Relation (default: Emergency Contact)"
                    placeholderTextColor={Colors.textSecondary}
                  />
                  <View style={styles.btnRow}>
                    <TouchableOpacity
                      onPress={() => {
                        setEditingContactId(null);
                        setAddingContact(false);
                      }}
                      style={styles.actionBtn}
                    >
                      <Text style={styles.actionText}>Cancel</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={saveInlineContact}
                      style={[styles.actionBtn, styles.primaryAction]}
                    >
                      <Text style={styles.primaryActionText}>Save</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}

              {contacts.map((c) => {
                const isRevealed = Boolean(revealedIds[c.id]);
                return (
                  <View key={c.id} style={styles.contactRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.contactName}>{c.name}</Text>
                      <TouchableOpacity
                        onPress={() => toggleReveal(c.id)}
                        accessibilityRole="button"
                        accessibilityLabel={isRevealed ? "Hide phone number" : "Reveal phone number"}
                      >
                        <Text style={styles.contactMeta}>
                          {isRevealed ? c.phone : maskPhoneNumber(c.phone)} • {c.relation}
                        </Text>
                      </TouchableOpacity>
                    </View>
                    <View style={styles.rowActions}>
                      <TouchableOpacity
                        onPress={() => startInlineEdit(c)}
                        style={styles.iconAction}
                        accessibilityRole="button"
                        accessibilityLabel={`Edit ${c.name}`}
                      >
                        <Ionicons name="create-outline" size={18} color={Colors.textPrimary} />
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => void handleWhatsAppContact(c)}
                        style={styles.iconAction}
                        accessibilityRole="button"
                        accessibilityLabel={`Open WhatsApp for ${c.name}`}
                      >
                        <Ionicons name="logo-whatsapp" size={18} color={Colors.primary} />
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => void handleSMSContact(c)}
                        style={styles.iconAction}
                        accessibilityRole="button"
                        accessibilityLabel={`Send SMS to ${c.name}`}
                      >
                        <Ionicons name="chatbox-outline" size={18} color={Colors.textPrimary} />
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              })}
            </View>
          </ScrollView>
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
    maxWidth: 400,
    backgroundColor: Colors.surfaceMuted,
    borderRadius: Radii.modal,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: Spacing.lg,
  },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: Spacing.md,
    gap: Spacing.sm,
  },
  headerLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.sm,
    flex: 1,
  },
  title: { color: Colors.textPrimary, fontSize: 16, fontWeight: "700", fontFamily: FontFamily.heading },
  sub: { color: Colors.textSecondary, fontSize: 12, marginTop: 2 },
  closeBtn: {
    width: TouchTarget.min,
    height: TouchTarget.min,
    borderRadius: Radii.control,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
  statsRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    backgroundColor: Colors.backgroundDeep,
    padding: Spacing.md,
    borderRadius: Radii.card,
    borderWidth: 1,
    borderColor: Colors.border,
    marginBottom: Spacing.md,
  },
  statItem: { alignItems: "center", flex: 1 },
  statLabel: { color: Colors.textSecondary, fontSize: 11 },
  statVal: { color: Colors.textPrimary, fontSize: 12, fontWeight: "700", marginTop: 2 },
  resultBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.sm,
    backgroundColor: Colors.warningSoft,
    borderWidth: 1,
    borderColor: Colors.warningBorder,
    borderRadius: Radii.control,
    padding: Spacing.sm,
    marginBottom: Spacing.md,
  },
  resultText: { color: Colors.textPrimary, fontSize: 12, flex: 1 },
  btnRow: { flexDirection: "row", gap: Spacing.sm, marginBottom: Spacing.md },
  actionBtn: {
    flex: 1,
    minHeight: TouchTarget.min,
    borderRadius: Radii.control,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: Spacing.xs,
    paddingHorizontal: Spacing.md,
  },
  actionText: { color: Colors.textPrimary, fontSize: 13, fontWeight: "700" },
  primaryAction: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  primaryActionText: { color: Colors.textOnPrimary, fontSize: 13, fontWeight: "700" },
  contactsBox: {
    backgroundColor: Colors.backgroundDeep,
    borderRadius: Radii.card,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: Spacing.md,
  },
  contactsHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: Spacing.sm,
  },
  contactsTitle: { color: Colors.primary, fontSize: 13, fontWeight: "700" },
  addBtn: {
    minHeight: TouchTarget.min,
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.xs,
    paddingHorizontal: Spacing.sm,
  },
  addText: { color: Colors.primary, fontSize: 13, fontWeight: "700" },
  editBox: { gap: Spacing.sm, marginBottom: Spacing.md },
  input: {
    backgroundColor: Colors.surfaceMuted,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: Radii.control,
    paddingHorizontal: Spacing.md,
    minHeight: TouchTarget.min,
    color: Colors.textPrimary,
    fontSize: 14,
  },
  contactRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: Colors.border,
    paddingVertical: Spacing.sm,
    gap: Spacing.sm,
  },
  contactName: { color: Colors.textPrimary, fontSize: 14, fontWeight: "700" },
  contactMeta: { color: Colors.textSecondary, fontSize: 12, marginTop: 2 },
  rowActions: { flexDirection: "row", gap: Spacing.xs },
  iconAction: {
    width: TouchTarget.min,
    height: TouchTarget.min,
    borderRadius: Radii.control,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
});
