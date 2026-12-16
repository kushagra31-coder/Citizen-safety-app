import React, { useState, useEffect } from "react";
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Linking,
  Share,
  Platform,
  ScrollView,
  TextInput,
  Alert,
} from "react-native";
import {
  emergencyContactsService,
  EmergencyContact,
  buildSOSBroadcastMessage,
  sendWhatsAppToPhone,
  sendSMSToPhones,
} from "../services/emergency-contacts";
import { TrailPoint, calculateTrailDistanceKm } from "../services/location-trail";

interface LiveShareModalProps {
  visible: boolean;
  onClose: () => void;
  latitude: number;
  longitude: number;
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
  const [editingContactId, setEditingContactId] = useState<string | null>(null);
  const [addingContact, setAddingContact] = useState(false);
  const [editName, setEditName] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const liveUrl = `https://citizensafety.app/track/${incidentId || "live-safe"}`;

  useEffect(() => {
    const unsubscribe = emergencyContactsService.subscribe(setContacts);
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (visible) {
      emergencyContactsService.getContacts().then(setContacts);
    } else {
      setEditingContactId(null);
      setAddingContact(false);
    }
  }, [visible]);

  const trailDistanceKm = calculateTrailDistanceKm(locationTrail);

  const shareText = buildSOSBroadcastMessage({
    latitude,
    longitude,
    incidentId,
    isSosActive,
    locationTrail,
  });

  const handleWhatsAppContact = async (contact: EmergencyContact) => {
    await sendWhatsAppToPhone(contact.phone, shareText);
  };

  const handleWhatsAppPicker = async () => {
    const url = `whatsapp://send?text=${encodeURIComponent(shareText)}`;
    try {
      await Linking.openURL(url);
    } catch {
      try {
        await Linking.openURL(`https://wa.me/?text=${encodeURIComponent(shareText)}`);
      } catch {
        await Share.share({ message: shareText });
      }
    }
  };

  const handleSMSAll = async () => {
    const phones = contacts.map((c) => c.phone);
    await sendSMSToPhones(phones, shareText);
  };

  const handleSMSContact = async (contact: EmergencyContact) => {
    await sendSMSToPhones([contact.phone], shareText);
  };

  const startInlineEdit = (c: EmergencyContact) => {
    setAddingContact(false);
    setEditingContactId(c.id);
    setEditName(c.name);
    setEditPhone(c.phone);
  };

  const startInlineAdd = () => {
    setEditingContactId(null);
    setAddingContact(true);
    setEditName("");
    setEditPhone("");
  };

  const saveInlineContact = async () => {
    try {
      if (editingContactId) {
        await emergencyContactsService.updateContact(editingContactId, {
          name: editName,
          phone: editPhone,
        });
        setEditingContactId(null);
      } else if (addingContact) {
        await emergencyContactsService.addContact({
          name: editName,
          phone: editPhone,
          relation: "Emergency Contact",
        });
        setAddingContact(false);
      }
    } catch (err: any) {
      Alert.alert("Invalid Contact", err?.message || "Enter a valid name and phone number.");
    }
  };

  const handleCopy = async () => {
    setCopied(true);
    if (Platform.OS === "web" && typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(liveUrl);
    } else {
      await Share.share({ message: shareText });
    }
    setTimeout(() => setCopied(false), 2500);
  };

  return (
    <Modal visible={visible} animationType="fade" transparent={true}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <View style={styles.headerRow}>
            <View style={styles.headerLeft}>
              <Text style={styles.shieldIcon}>📡</Text>
              <View>
                <Text style={styles.title}>
                  {isSosActive ? "🚨 SOS Location & Trace Alert" : "Send Location & Travelled Trace"}
                </Text>
                <Text style={styles.sub}>Real-Time Editable Contacts • WhatsApp & SMS</Text>
              </View>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Text style={styles.closeText}>✕</Text>
            </TouchableOpacity>
          </View>

          <ScrollView style={{ maxHeight: 500 }} showsVerticalScrollIndicator={false}>
            {/* Real-time stats */}
            <View style={styles.statsRow}>
              <View style={styles.statItem}>
                <Text style={styles.statLabel}>COORDINATES</Text>
                <Text style={styles.statVal}>
                  {latitude.toFixed(4)}, {longitude.toFixed(4)}
                </Text>
              </View>
              <View style={styles.statItem}>
                <Text style={styles.statLabel}>TRACE</Text>
                <Text style={[styles.statVal, { color: "#38bdf8" }]}>
                  {trailDistanceKm.toFixed(2)} km ({locationTrail.length})
                </Text>
              </View>
              <View style={styles.statItem}>
                <Text style={styles.statLabel}>CONTACTS</Text>
                <Text style={[styles.statVal, { color: "#34d399" }]}>{contacts.length} Ready</Text>
              </View>
            </View>

            {/* Fast Broadcast Buttons */}
            <Text style={styles.actionsHeader}>SEND LIVE LOCATION + TRACE TO CONTACTS</Text>
            <View style={styles.btnRow}>
              <TouchableOpacity onPress={handleSMSAll} style={[styles.shareBtn, styles.smsBtn]}>
                <Text style={styles.btnIcon}>✉️</Text>
                <Text style={styles.shareBtnText}>SMS All ({contacts.length})</Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={contacts[0] ? () => handleWhatsAppContact(contacts[0]) : handleWhatsAppPicker}
                style={[styles.shareBtn, styles.whatsappBtn]}
              >
                <Text style={styles.btnIcon}>💬</Text>
                <Text style={styles.shareBtnText} numberOfLines={1}>
                  {contacts[0] ? `WA: ${contacts[0].name}` : "WhatsApp"}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity onPress={handleCopy} style={[styles.shareBtn, styles.moreBtn]}>
                <Text style={styles.btnIcon}>🔗</Text>
                <Text style={styles.shareBtnText}>{copied ? "Copied" : "Share"}</Text>
              </TouchableOpacity>
            </View>

            {/* Real Saved Emergency Contacts with Real-Time Edit + 1-Tap WhatsApp & SMS */}
            <View style={styles.guardianStatusBox}>
              <View style={styles.guardianBoxHeader}>
                <Text style={styles.guardianStatusTitle}>Trusted Contacts (Real-Time)</Text>
                <View style={{ flexDirection: "row", gap: 12 }}>
                  <TouchableOpacity onPress={startInlineAdd}>
                    <Text style={styles.addInlineText}>+ Add</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={handleWhatsAppPicker}>
                    <Text style={styles.waAnyText}>WA Picker ↗</Text>
                  </TouchableOpacity>
                </View>
              </View>

              {(addingContact || editingContactId) && (
                <View style={styles.inlineEditBox}>
                  <Text style={styles.inlineEditTitle}>
                    {editingContactId ? "Update Contact Number" : "Add New Contact"}
                  </Text>
                  <TextInput
                    style={styles.inlineInput}
                    value={editName}
                    onChangeText={setEditName}
                    placeholder="Contact name"
                    placeholderTextColor="#64748b"
                  />
                  <TextInput
                    style={styles.inlineInput}
                    value={editPhone}
                    onChangeText={setEditPhone}
                    placeholder="Phone (e.g. 9302266309 or +91...)"
                    placeholderTextColor="#64748b"
                    keyboardType="phone-pad"
                  />
                  <View style={{ flexDirection: "row", gap: 8 }}>
                    <TouchableOpacity
                      onPress={() => {
                        setEditingContactId(null);
                        setAddingContact(false);
                      }}
                      style={styles.inlineCancelBtn}
                    >
                      <Text style={styles.inlineCancelText}>Cancel</Text>
                    </TouchableOpacity>
                    <TouchableOpacity onPress={saveInlineContact} style={styles.inlineSaveBtn}>
                      <Text style={styles.inlineSaveText}>Save Real Time</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}

              {contacts.length === 0 ? (
                <Text style={styles.emptyContactText}>
                  No contacts saved. Tap "+ Add" above to add a phone number.
                </Text>
              ) : (
                contacts.map((c) => (
                  <View key={c.id} style={styles.guardianRow}>
                    <View style={{ flex: 1, paddingRight: 8 }}>
                      <Text style={styles.guardianName}>
                        {c.name} {c.isSelf ? "(You)" : ""}
                      </Text>
                      <Text style={styles.guardianPhone}>
                        {c.phone} • {c.relation}
                      </Text>
                    </View>
                    <View style={styles.rowActions}>
                      <TouchableOpacity
                        onPress={() => startInlineEdit(c)}
                        style={styles.miniEditBtn}
                      >
                        <Text style={styles.miniEditText}>✏️</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => handleWhatsAppContact(c)}
                        style={styles.miniWaBtn}
                      >
                        <Text style={styles.miniBtnText}>💬 WA</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => handleSMSContact(c)}
                        style={styles.miniSmsBtn}
                      >
                        <Text style={styles.miniBtnText}>✉️ SMS</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ))
              )}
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
    backgroundColor: "rgba(3, 7, 18, 0.8)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  card: {
    width: "100%",
    maxWidth: 390,
    backgroundColor: "#0d1527",
    borderRadius: 24,
    borderWidth: 1.5,
    borderColor: "#1e3a8a",
    padding: 20,
  },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 14,
  },
  headerLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    flex: 1,
  },
  shieldIcon: {
    fontSize: 26,
  },
  title: {
    color: "#FFFFFF",
    fontSize: 16,
    fontWeight: "900",
  },
  sub: {
    color: "#38bdf8",
    fontSize: 11,
    fontWeight: "700",
  },
  closeBtn: {
    padding: 6,
  },
  closeText: {
    color: "#94a3b8",
    fontSize: 18,
    fontWeight: "700",
  },
  statsRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    backgroundColor: "#090e1d",
    padding: 12,
    borderRadius: 12,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: "#1e293b",
  },
  statItem: {
    alignItems: "center",
  },
  statLabel: {
    color: "#64748b",
    fontSize: 9,
    fontWeight: "800",
  },
  statVal: {
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "800",
    marginTop: 2,
  },
  actionsHeader: {
    color: "#94a3b8",
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.5,
    marginBottom: 10,
  },
  btnRow: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 14,
  },
  shareBtn: {
    flex: 1,
    paddingVertical: 12,
    paddingHorizontal: 6,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  whatsappBtn: {
    backgroundColor: "#15803d",
  },
  smsBtn: {
    backgroundColor: "#0369a1",
  },
  moreBtn: {
    backgroundColor: "#475569",
  },
  btnIcon: {
    fontSize: 16,
    marginBottom: 2,
  },
  shareBtnText: {
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "800",
  },
  guardianStatusBox: {
    backgroundColor: "#090e1d",
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#1e293b",
  },
  guardianBoxHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 10,
  },
  guardianStatusTitle: {
    color: "#38bdf8",
    fontSize: 11,
    fontWeight: "800",
  },
  addInlineText: {
    color: "#f472b6",
    fontSize: 11,
    fontWeight: "800",
  },
  waAnyText: {
    color: "#34d399",
    fontSize: 11,
    fontWeight: "700",
  },
  inlineEditBox: {
    backgroundColor: "#0d1527",
    borderWidth: 1,
    borderColor: "#be185d",
    borderRadius: 12,
    padding: 10,
    marginBottom: 10,
    gap: 8,
  },
  inlineEditTitle: {
    color: "#f9a8d4",
    fontSize: 11,
    fontWeight: "800",
  },
  inlineInput: {
    backgroundColor: "#080d1a",
    borderWidth: 1,
    borderColor: "#1e293b",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    color: "#ffffff",
    fontSize: 13,
  },
  inlineCancelBtn: {
    flex: 1,
    backgroundColor: "#1e293b",
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: "center",
  },
  inlineCancelText: {
    color: "#cbd5e1",
    fontSize: 12,
    fontWeight: "700",
  },
  inlineSaveBtn: {
    flex: 1,
    backgroundColor: "#be185d",
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: "center",
  },
  inlineSaveText: {
    color: "#ffffff",
    fontSize: 12,
    fontWeight: "800",
  },
  emptyContactText: {
    color: "#64748b",
    fontSize: 12,
    paddingVertical: 6,
  },
  guardianRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: "#1e293b",
  },
  guardianName: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "700",
  },
  guardianPhone: {
    color: "#94a3b8",
    fontSize: 11,
    marginTop: 2,
  },
  rowActions: {
    flexDirection: "row",
    gap: 5,
    alignItems: "center",
  },
  miniEditBtn: {
    backgroundColor: "#1e293b",
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 8,
  },
  miniEditText: {
    fontSize: 11,
  },
  miniWaBtn: {
    backgroundColor: "#15803d",
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 8,
  },
  miniSmsBtn: {
    backgroundColor: "#0369a1",
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 8,
  },
  miniBtnText: {
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "800",
  },
});
