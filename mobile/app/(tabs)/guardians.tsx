import React, { useState, useEffect } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Alert,
  ActivityIndicator,
  TextInput,
  Modal,
} from "react-native";
import { fetchGuardiansAPI, createGuardianInviteAPI, acceptGuardianInviteAPI } from "../../src/services/api";
import {
  emergencyContactsService,
  EmergencyContact,
  sendWhatsAppToPhone,
  sendSMSToPhones,
} from "../../src/services/emergency-contacts";

export default function GuardiansScreen() {
  const [contacts, setContacts] = useState<EmergencyContact[]>([]);
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [acceptTokenInput, setAcceptTokenInput] = useState("");
  const [acceptingInvite, setAcceptingInvite] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  // Add / Edit Contact Modal state
  const [modalVisible, setModalVisible] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [nameInput, setNameInput] = useState("");
  const [phoneInput, setPhoneInput] = useState("");
  const [relationInput, setRelationInput] = useState("");

  const loadGuardians = async () => {
    setIsLoading(true);
    try {
      const localList = await emergencyContactsService.getContacts();
      setContacts(localList);

      // Also sync any accepted backend guardians without overwriting user-saved phone contacts
      const remoteList = await fetchGuardiansAPI();
      if (Array.isArray(remoteList) && remoteList.length > 0) {
        const merged = [...localList];
        for (const r of remoteList) {
          const rPhone = r.phone || r.phone_number || "";
          const exists = merged.some(
            (c) =>
              c.id === r.id ||
              (rPhone && c.phone.replace(/\D/g, "").endsWith(rPhone.replace(/\D/g, "").slice(-10)))
          );
          if (!exists && (r.display_name || r.guardian_name)) {
            merged.push({
              id: r.id,
              name: r.display_name || r.guardian_name,
              phone: rPhone || "Linked Account",
              relation: "App Guardian",
              status: "Consented",
            });
          }
        }
        setContacts(merged);
      }
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    const unsubscribe = emergencyContactsService.subscribe(setContacts);
    loadGuardians();
    return unsubscribe;
  }, []);

  const openAddModal = () => {
    setEditingId(null);
    setNameInput("");
    setPhoneInput("");
    setRelationInput("");
    setModalVisible(true);
  };

  const openEditModal = (contact: EmergencyContact) => {
    setEditingId(contact.id);
    setNameInput(contact.name);
    setPhoneInput(contact.phone);
    setRelationInput(contact.relation);
    setModalVisible(true);
  };

  const handleSaveContact = async () => {
    try {
      if (editingId) {
        const updated = await emergencyContactsService.updateContact(editingId, {
          name: nameInput,
          phone: phoneInput,
          relation: relationInput || "Emergency Contact",
        });
        setContacts(updated);
      } else {
        const updated = await emergencyContactsService.addContact({
          name: nameInput,
          phone: phoneInput,
          relation: relationInput || "Emergency Contact",
        });
        setContacts(updated);
      }
      setModalVisible(false);
    } catch (err: any) {
      Alert.alert("Invalid Contact", err?.message || "Check contact name and phone number.");
    }
  };

  const handleCreateInvite = async () => {
    const targetContact = contacts.find((c) => !c.isSelf) || contacts[0];
    const nextPriority = Math.max(1, contacts.filter((c) => !c.isSelf).length + 1);
    const res = await createGuardianInviteAPI(
      targetContact?.name || "Trusted Guardian",
      targetContact?.phone || "+919876543210",
      nextPriority
    );
    if (res && res.token) {
      setInviteUrl(res.token);
      Alert.alert(
        "Guardian Invite Token Ready",
        `Have your guardian sign in and paste this token in Guardians → Accept Invite:\n\n${res.token}`
      );
    } else if (res && res.invite_url) {
      setInviteUrl(res.invite_url);
      Alert.alert("Invite Link Generated", `Share with your guardian:\n${res.invite_url}`);
    } else {
      Alert.alert(
        "Backend Offline or Demo Mode",
        "Sign in with a real account and ensure the backend API is reachable to generate a live guardian invite token."
      );
    }
  };

  const handleAcceptInvite = async () => {
    const trimmed = acceptTokenInput.trim();
    if (!trimmed) {
      Alert.alert("Invite Token Required", "Paste the guardian invite token you received.");
      return;
    }
    setAcceptingInvite(true);
    try {
      const res = await acceptGuardianInviteAPI(trimmed);
      if (res.ok) {
        setAcceptTokenInput("");
        Alert.alert("Guardian Linked", "You are now linked as an accepted guardian for live SOS alerts.");
        await loadGuardians();
      } else {
        Alert.alert("Invite Not Accepted", res.error || "Check the token and try again.");
      }
    } finally {
      setAcceptingInvite(false);
    }
  };

  const handleRemoveContact = (id: string, name: string) => {
    Alert.alert("Remove Guardian", `Are you sure you want to remove ${name}?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Remove",
        style: "destructive",
        onPress: async () => {
          const updated = await emergencyContactsService.removeContact(id);
          setContacts(updated);
        },
      },
    ]);
  };

  const handleTestWhatsApp = async (contact: EmergencyContact) => {
    const msg = `🛡️ Citizen Safety Test Alert: ${contact.name}, you are registered as my trusted emergency contact.`;
    await sendWhatsAppToPhone(contact.phone, msg);
  };

  const handleTestSMS = async (contact: EmergencyContact) => {
    const msg = `🛡️ Citizen Safety Test SMS: ${contact.name}, you are registered as my trusted emergency contact.`;
    await sendSMSToPhones([contact.phone], msg);
  };

  const handleBroadcastSMSAll = async () => {
    const phones = contacts.map((c) => c.phone);
    const msg = `🛡️ Citizen Safety Network Check: Confirming emergency SMS reachability for trusted contacts.`;
    await sendSMSToPhones(phones, msg);
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {/* Pink Step Badge */}
      <Text style={styles.stepBadge}>STEP 3 - GUARDIAN NETWORK</Text>

      <Text style={styles.title}>Trusted Guardians 🛡️</Text>
      <Text style={styles.sub}>
        Real SMS & WhatsApp emergency contacts saved locally on your device.
      </Text>

      {/* Primary Action Buttons */}
      <View style={styles.topActionRow}>
        <TouchableOpacity
          onPress={openAddModal}
          activeOpacity={0.7}
          style={[styles.addBtn, { flex: 1 }]}
          accessibilityRole="button"
          accessibilityLabel="Add emergency contact phone number"
        >
          <Text style={styles.addBtnText}>+ Add Real Contact</Text>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={handleBroadcastSMSAll}
          activeOpacity={0.7}
          style={styles.smsAllBtn}
        >
          <Text style={styles.smsAllBtnText}>✉️ SMS All</Text>
        </TouchableOpacity>
      </View>

      <TouchableOpacity
        onPress={handleCreateInvite}
        activeOpacity={0.7}
        style={styles.inviteLinkBtn}
      >
        <Text style={styles.inviteLinkBtnText}>🔗 Generate Guardian App Invite Link</Text>
      </TouchableOpacity>

      {inviteUrl && (
        <View style={styles.inviteCard}>
          <Text style={styles.inviteCardTitle}>Active Guardian Invite Token (tap & hold to copy):</Text>
          <Text style={styles.inviteUrl} selectable>{inviteUrl}</Text>
        </View>
      )}

      <View style={styles.acceptInviteCard}>
        <Text style={styles.acceptInviteTitle}>Accept a Guardian Invite</Text>
        <View style={styles.acceptInviteRow}>
          <TextInput
            style={styles.acceptInviteInput}
            value={acceptTokenInput}
            onChangeText={setAcceptTokenInput}
            placeholder="Paste invite token here..."
            placeholderTextColor="#64748b"
            autoCapitalize="none"
            autoCorrect={false}
          />
          <TouchableOpacity
            onPress={handleAcceptInvite}
            disabled={acceptingInvite}
            style={styles.acceptInviteBtn}
            activeOpacity={0.7}
          >
            <Text style={styles.acceptInviteBtnText}>
              {acceptingInvite ? "..." : "Accept"}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Active Contacts Header */}
      <Text style={styles.sectionHeader}>ACTIVE CONTACTS ({contacts.length})</Text>

      {/* Contacts List */}
      {isLoading ? (
        <View style={styles.emptyCard}>
          <ActivityIndicator size="small" color="#ec4899" />
          <Text style={[styles.emptyText, { marginTop: 8 }]}>Loading guardian network...</Text>
        </View>
      ) : contacts.length === 0 ? (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyText}>
            No active trusted guardians added yet. Tap "+ Add Real Contact" above.
          </Text>
        </View>
      ) : (
        contacts.map((g) => (
          <View key={g.id} style={styles.contactCard}>
            <View style={styles.cardTopRow}>
              <View style={styles.avatarCircle}>
                <Text style={styles.avatarIcon}>{g.isSelf ? "📱" : "🛡️"}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.contactName}>
                  {g.name} {g.isSelf ? "(You)" : ""}
                </Text>
                <Text style={styles.contactSub}>
                  {g.phone} • {g.relation}
                </Text>
              </View>
              <View style={styles.consentedBadge}>
                <Text style={styles.consentedText}>{g.status}</Text>
              </View>
            </View>

            <View style={styles.cardActionsRow}>
              <TouchableOpacity
                onPress={() => handleTestWhatsApp(g)}
                style={styles.waPill}
                activeOpacity={0.7}
              >
                <Text style={styles.pillText}>💬 WhatsApp</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => handleTestSMS(g)}
                style={styles.smsPill}
                activeOpacity={0.7}
              >
                <Text style={styles.pillText}>✉️ SMS</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => openEditModal(g)}
                style={styles.editPill}
                activeOpacity={0.7}
              >
                <Text style={styles.editPillText}>Edit</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => handleRemoveContact(g.id, g.name)}
                style={styles.removePill}
                activeOpacity={0.7}
              >
                <Text style={styles.removeText}>Remove</Text>
              </TouchableOpacity>
            </View>
          </View>
        ))
      )}

      {/* Add / Edit Contact Modal */}
      <Modal visible={modalVisible} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>
              {editingId ? "Edit Emergency Contact" : "Add Emergency Contact"}
            </Text>
            <Text style={styles.modalSub}>
              Saved locally for 1-tap WhatsApp & SMS SOS broadcasting.
            </Text>

            <Text style={styles.inputLabel}>NAME</Text>
            <TextInput
              style={styles.input}
              value={nameInput}
              onChangeText={setNameInput}
              placeholder="e.g. Kushagra Brother"
              placeholderTextColor="#64748b"
            />

            <Text style={styles.inputLabel}>PHONE NUMBER (e.g. 9302266309 or +919302266309)</Text>
            <TextInput
              style={styles.input}
              value={phoneInput}
              onChangeText={setPhoneInput}
              placeholder="10-digit or +91..."
              placeholderTextColor="#64748b"
              keyboardType="phone-pad"
            />

            <Text style={styles.inputLabel}>RELATION</Text>
            <TextInput
              style={styles.input}
              value={relationInput}
              onChangeText={setRelationInput}
              placeholder="e.g. Brother, Mother, My Number"
              placeholderTextColor="#64748b"
            />

            <View style={styles.modalBtnRow}>
              <TouchableOpacity
                onPress={() => setModalVisible(false)}
                style={styles.modalCancelBtn}
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={handleSaveContact} style={styles.modalSaveBtn}>
                <Text style={styles.modalSaveText}>Save Contact</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#080d1a" },
  content: { paddingHorizontal: 16, paddingTop: 54, paddingBottom: 40 },
  stepBadge: { color: "#ec4899", fontSize: 11, fontWeight: "900", letterSpacing: 0.5, marginBottom: 4 },
  title: { color: "#FFFFFF", fontSize: 26, fontWeight: "900", marginBottom: 4 },
  sub: { color: "#94a3b8", fontSize: 13, marginBottom: 18 },
  topActionRow: { flexDirection: "row", gap: 10, marginBottom: 10 },
  addBtn: {
    backgroundColor: "#be185d",
    paddingVertical: 15,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  addBtnText: { color: "#FFFFFF", fontWeight: "900", fontSize: 15 },
  smsAllBtn: {
    backgroundColor: "#0369a1",
    paddingVertical: 15,
    paddingHorizontal: 16,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  smsAllBtnText: { color: "#FFFFFF", fontWeight: "900", fontSize: 14 },
  inviteLinkBtn: {
    backgroundColor: "#0d1527",
    borderWidth: 1,
    borderColor: "#1e3a8a",
    paddingVertical: 12,
    borderRadius: 14,
    alignItems: "center",
    marginBottom: 20,
  },
  inviteLinkBtnText: { color: "#38bdf8", fontWeight: "800", fontSize: 13 },
  inviteCard: {
    backgroundColor: "#0d1527",
    padding: 16,
    borderRadius: 16,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: "#38bdf8",
  },
  inviteCardTitle: { color: "#38bdf8", fontSize: 12, fontWeight: "800" },
  inviteUrl: { color: "#FFFFFF", fontSize: 13, marginTop: 4 },
  sectionHeader: {
    color: "#94a3b8",
    fontSize: 12,
    fontWeight: "800",
    textTransform: "uppercase",
    marginBottom: 12,
  },
  emptyCard: {
    backgroundColor: "#0d1527",
    padding: 20,
    borderRadius: 16,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#1e293b",
  },
  emptyText: { color: "#64748b", fontSize: 13, textAlign: "center" },
  contactCard: {
    backgroundColor: "#0d1527",
    borderWidth: 1,
    borderColor: "#1e293b",
    padding: 16,
    borderRadius: 20,
    marginBottom: 12,
    gap: 12,
  },
  cardTopRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  avatarCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "#1e293b",
    justifyContent: "center",
    alignItems: "center",
  },
  avatarIcon: { fontSize: 20 },
  contactName: { color: "#FFFFFF", fontSize: 16, fontWeight: "800" },
  contactSub: { color: "#94a3b8", fontSize: 12, marginTop: 2 },
  consentedBadge: {
    backgroundColor: "#0891b2",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  consentedText: { color: "#FFFFFF", fontWeight: "800", fontSize: 11 },
  cardActionsRow: {
    flexDirection: "row",
    gap: 8,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: "#1e293b",
  },
  waPill: {
    flex: 1,
    backgroundColor: "#15803d",
    paddingVertical: 8,
    borderRadius: 10,
    alignItems: "center",
  },
  smsPill: {
    flex: 1,
    backgroundColor: "#0369a1",
    paddingVertical: 8,
    borderRadius: 10,
    alignItems: "center",
  },
  editPill: {
    backgroundColor: "#1e293b",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    alignItems: "center",
  },
  removePill: {
    backgroundColor: "#3f1419",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    alignItems: "center",
  },
  pillText: { color: "#FFFFFF", fontSize: 12, fontWeight: "800" },
  editPillText: { color: "#38bdf8", fontSize: 12, fontWeight: "700" },
  removeText: { color: "#f87171", fontSize: 12, fontWeight: "700" },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(3, 7, 18, 0.85)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  modalCard: {
    width: "100%",
    maxWidth: 380,
    backgroundColor: "#0d1527",
    borderRadius: 22,
    borderWidth: 1.5,
    borderColor: "#be185d",
    padding: 20,
  },
  modalTitle: { color: "#FFFFFF", fontSize: 18, fontWeight: "900", marginBottom: 4 },
  modalSub: { color: "#94a3b8", fontSize: 12, marginBottom: 16 },
  inputLabel: {
    color: "#38bdf8",
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.4,
    marginBottom: 6,
  },
  input: {
    backgroundColor: "#080d1a",
    borderWidth: 1,
    borderColor: "#1e293b",
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    color: "#FFFFFF",
    fontSize: 14,
    marginBottom: 14,
  },
  modalBtnRow: { flexDirection: "row", gap: 10, marginTop: 4 },
  modalCancelBtn: {
    flex: 1,
    backgroundColor: "#1e293b",
    paddingVertical: 13,
    borderRadius: 12,
    alignItems: "center",
  },
  modalCancelText: { color: "#cbd5e1", fontWeight: "700", fontSize: 14 },
  modalSaveBtn: {
    flex: 1,
    backgroundColor: "#be185d",
    paddingVertical: 13,
    borderRadius: 12,
    alignItems: "center",
  },
  modalSaveText: { color: "#FFFFFF", fontWeight: "900", fontSize: 14 },
  acceptInviteCard: {
    backgroundColor: "#0d1527",
    borderWidth: 1,
    borderColor: "#1e293b",
    borderRadius: 14,
    padding: 12,
    marginBottom: 18,
  },
  acceptInviteTitle: {
    color: "#cbd5e1",
    fontSize: 12,
    fontWeight: "800",
    marginBottom: 8,
  },
  acceptInviteRow: {
    flexDirection: "row",
    gap: 8,
    alignItems: "center",
  },
  acceptInviteInput: {
    flex: 1,
    backgroundColor: "#080d1a",
    borderWidth: 1,
    borderColor: "#1e293b",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: "#FFFFFF",
    fontSize: 13,
  },
  acceptInviteBtn: {
    backgroundColor: "#0284c7",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
  },
  acceptInviteBtnText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "800",
  },
});
