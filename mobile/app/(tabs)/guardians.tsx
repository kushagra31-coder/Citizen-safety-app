import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import {
  acceptGuardianInviteAPI,
  createGuardianInviteDetailedAPI,
  fetchGuardiansAPI,
} from "../../src/services/api";
import {
  EmergencyContact,
  callPhoneNumber,
  emergencyContactsService,
  maskPhoneNumber,
  sendSMSToPhones,
  sendWhatsAppToPhone,
} from "../../src/services/emergency-contacts";
import {
  sosDiagnostics,
  SosDiagnosticsSnapshot,
} from "../../src/services/sos-diagnostics";
import { HandsFreeWizardModal } from "../../src/components/HandsFreeWizardModal";
import { useAuth } from "../../src/context/AuthContext";
import { Colors, FontFamily, Radii, Spacing, TouchTarget } from "../../src/theme/tokens";

export default function GuardiansScreen() {
  const { isDemoSession } = useAuth();
  const [contacts, setContacts] = useState<EmergencyContact[]>([]);
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const [diag, setDiag] = useState<SosDiagnosticsSnapshot>(sosDiagnostics.getSnapshot());
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [acceptTokenInput, setAcceptTokenInput] = useState("");
  const [acceptingInvite, setAcceptingInvite] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [showHandsFreeWizard, setShowHandsFreeWizard] = useState(false);

  const [modalVisible, setModalVisible] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [nameInput, setNameInput] = useState("");
  const [phoneInput, setPhoneInput] = useState("");
  const [relationInput, setRelationInput] = useState("Emergency Contact");

  const loadGuardians = async () => {
    setIsLoading(true);
    try {
      const localList = await emergencyContactsService.getContacts();
      setContacts(localList);

      if (!isDemoSession) {
        const remoteList = await fetchGuardiansAPI();
        if (Array.isArray(remoteList) && remoteList.length > 0) {
          const merged = [...localList];
          for (const r of remoteList) {
            if (r.revoked_at || (r.status && r.status !== "accepted")) continue;
            const rPhone = r.phone || r.phone_number || "";
            const exists = merged.some(
              (c) =>
                c.id === r.id ||
                (rPhone &&
                  c.phone.replace(/\D/g, "").endsWith(rPhone.replace(/\D/g, "").slice(-10)))
            );
            if (!exists && (r.display_name || r.guardian_name)) {
              merged.push({
                id: String(r.id),
                name: r.display_name || r.guardian_name,
                phone: rPhone || "Linked account",
                relation: "Emergency Contact",
                status: "Consented",
              });
            }
          }
          setContacts(merged);
        }
      }
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    const unsubContacts = emergencyContactsService.subscribe(setContacts);
    const unsubDiag = sosDiagnostics.subscribe(setDiag);
    void loadGuardians();
    return () => {
      unsubContacts();
      unsubDiag();
    };
  }, [isDemoSession]);

  const openAddModal = () => {
    setEditingId(null);
    setNameInput("");
    setPhoneInput("");
    setRelationInput("Emergency Contact");
    setModalVisible(true);
  };

  const openEditModal = (contact: EmergencyContact) => {
    setEditingId(contact.id);
    setNameInput(contact.name);
    setPhoneInput(contact.phone);
    setRelationInput(contact.relation || "Emergency Contact");
    setModalVisible(true);
  };

  const handleSaveContact = async () => {
    try {
      if (editingId) {
        const updated = await emergencyContactsService.updateContact(editingId, {
          name: nameInput,
          phone: phoneInput,
          relation: relationInput.trim() || "Emergency Contact",
        });
        setContacts(updated);
      } else {
        const updated = await emergencyContactsService.addContact({
          name: nameInput,
          phone: phoneInput,
          relation: relationInput.trim() || "Emergency Contact",
        });
        setContacts(updated);
      }
      setModalVisible(false);
    } catch (err: any) {
      Alert.alert("Invalid contact", err?.message || "Check contact name and phone number.");
    }
  };

  const handleCreateInvite = async () => {
    setInviteError(null);
    if (isDemoSession) {
      setInviteError("Demo session (local only) cannot generate server invites.");
      return;
    }
    const targetContact = contacts.find((c) => !c.isSelf) || contacts[0];
    const nextPriority = Math.max(1, contacts.filter((c) => !c.isSelf).length + 1);
    const res = await createGuardianInviteDetailedAPI(
      targetContact?.name || "Trusted Guardian",
      targetContact?.phone || "",
      nextPriority
    );
    if (res.ok && (res.data?.token || res.data?.invite_url)) {
      const value = res.data.token || res.data.invite_url || null;
      setInviteUrl(value);
      setActionNotice("Invite token ready. Share it with your guardian to accept.");
    } else {
      setInviteError(res.error || "Could not create guardian invite.");
    }
  };

  const handleAcceptInvite = async () => {
    setInviteError(null);
    if (isDemoSession) {
      setInviteError("Sign in with a verified account to accept guardian invites.");
      return;
    }
    const trimmed = acceptTokenInput.trim();
    if (!trimmed) {
      setInviteError("Paste the guardian invite token first.");
      return;
    }
    setAcceptingInvite(true);
    try {
      const res = await acceptGuardianInviteAPI(trimmed);
      if (res.ok) {
        setAcceptTokenInput("");
        setActionNotice("Guardian linked for live SOS push alerts.");
        await loadGuardians();
      } else {
        setInviteError(res.error || "Invite was not accepted.");
      }
    } finally {
      setAcceptingInvite(false);
    }
  };

  const handleRemoveContact = (id: string, name: string) => {
    Alert.alert("Remove contact", `Remove ${name} from emergency contacts?`, [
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

  const handleTestSMS = async (contact: EmergencyContact) => {
    Alert.alert(
      "Sends a real SMS",
      `This will send a real cellular SMS to ${contact.name} (${maskPhoneNumber(contact.phone)}). Continue?`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Send real SMS",
          onPress: async () => {
            const msg = `Citizen Safety test alert: ${contact.name}, you are listed as an emergency contact.`;
            const res = await sendSMSToPhones([contact.phone], msg);
            setActionNotice(res.summary);
          },
        },
      ]
    );
  };

  const handleTestWhatsApp = async (contact: EmergencyContact) => {
    const msg = `Citizen Safety test alert: ${contact.name}, you are listed as an emergency contact.`;
    const res = await sendWhatsAppToPhone(contact.phone, msg);
    setActionNotice(res.reason);
  };

  const handleCallContact = async (contact: EmergencyContact) => {
    const res = await callPhoneNumber(contact.phone);
    setActionNotice(res.summary);
  };

  const toggleReveal = (id: string) => {
    setRevealedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const initials = (name: string) =>
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() || "")
      .join("") || "G";

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Guardians and contacts</Text>
      <Text style={styles.sub}>
        Trusted contacts receive alerts when SOS triggers or when you start a Safe Journey.
      </Text>

      {/* Calm optional hands-free setup card */}
      {diag.nativeModuleAvailable && !diag.sendSmsGranted && !diag.handsFreeBannerDismissed ? (
        <View style={styles.handsFreeInfoCard}>
          <Ionicons name="flash-outline" size={20} color={Colors.primary} />
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={styles.cardTitle}>Optional: Hands-free background alerts</Text>
            <Text style={styles.cardSub}>
              Cloud push and SMS composer already work with zero permissions. Enable hands-free only if you want silent background SMS during panic.
            </Text>
            <View style={styles.inlineRow}>
              <TouchableOpacity
                onPress={() => setShowHandsFreeWizard(true)}
                style={styles.infoPrimaryBtn}
                accessibilityRole="button"
                accessibilityLabel="Open guided hands-free setup wizard"
              >
                <Text style={styles.primaryBtnText}>Enable hands-free</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => sosDiagnostics.update({ handsFreeBannerDismissed: true }, true)}
                style={styles.secondaryBtn}
                accessibilityRole="button"
                accessibilityLabel="Dismiss optional hands-free card"
              >
                <Text style={styles.secondaryBtnText}>Not now</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      ) : null}

      {actionNotice ? (
        <View style={styles.noticeCard} accessibilityLiveRegion="polite">
          <Ionicons name="information-circle-outline" size={18} color={Colors.primary} />
          <Text style={styles.noticeText}>{actionNotice}</Text>
        </View>
      ) : null}

      {/* Add contact button */}
      <TouchableOpacity
        onPress={openAddModal}
        style={styles.primaryBtn}
        accessibilityRole="button"
        accessibilityLabel="Add emergency contact"
      >
        <Ionicons name="person-add-outline" size={18} color={Colors.textOnPrimary} />
        <Text style={styles.primaryBtnText}>Add emergency contact</Text>
      </TouchableOpacity>

      {/* Server Guardian Invite Card */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Linked app guardian invite</Text>
        <Text style={styles.cardSub}>
          {isDemoSession
            ? "Disabled in demo mode. Sign in with a real account to generate or accept server invites."
            : "Creates a server invite token for live FCM push notifications and guardian web acknowledgement."}
        </Text>

        {inviteError ? (
          <View style={styles.errorBanner}>
            <Ionicons name="alert-circle-outline" size={16} color={Colors.warning} />
            <Text style={styles.errorText}>{inviteError}</Text>
          </View>
        ) : null}

        <TouchableOpacity
          onPress={() => void handleCreateInvite()}
          disabled={isDemoSession}
          style={[styles.secondaryBtnFull, isDemoSession && styles.disabled]}
          accessibilityRole="button"
          accessibilityLabel="Generate guardian invite token"
        >
          <Ionicons name="link-outline" size={18} color={Colors.primary} />
          <Text style={styles.secondaryBtnText}>Generate invite token</Text>
        </TouchableOpacity>

        {inviteUrl ? (
          <View style={styles.inviteTokenBox}>
            <Text style={styles.inviteLabel}>Share token (tap and hold to copy):</Text>
            <Text style={styles.inviteValue} selectable>
              {inviteUrl}
            </Text>
          </View>
        ) : null}

        <View style={styles.acceptRow}>
          <TextInput
            style={styles.acceptInput}
            value={acceptTokenInput}
            onChangeText={setAcceptTokenInput}
            placeholder="Paste received invite token"
            placeholderTextColor={Colors.textSecondary}
            autoCapitalize="none"
            autoCorrect={false}
            editable={!isDemoSession}
          />
          <TouchableOpacity
            onPress={() => void handleAcceptInvite()}
            disabled={acceptingInvite || isDemoSession}
            style={[styles.acceptBtn, isDemoSession && styles.disabled]}
            accessibilityRole="button"
            accessibilityLabel="Accept guardian invite token"
          >
            <Text style={styles.acceptBtnText}>{acceptingInvite ? "..." : "Accept"}</Text>
          </TouchableOpacity>
        </View>
      </View>

      <Text style={styles.sectionHeader}>Saved contacts ({contacts.length})</Text>

      {isLoading ? (
        <View style={styles.emptyCard}>
          <ActivityIndicator size="small" color={Colors.primary} />
          <Text style={styles.cardSub}>Loading contacts...</Text>
        </View>
      ) : contacts.length === 0 ? (
        <View style={styles.emptyCard}>
          <Text style={styles.cardSub}>
            No emergency contacts saved yet. Add at least one consented contact before arming SOS.
          </Text>
          {isDemoSession ? (
            <TouchableOpacity
              onPress={() => void emergencyContactsService.loadDemoPlaceholderContact()}
              style={styles.secondaryBtnFull}
              accessibilityRole="button"
              accessibilityLabel="Load fake demo contact 00000-00000 that cannot dial"
            >
              <Ionicons name="flask-outline" size={16} color={Colors.warning} />
              <Text style={styles.secondaryBtnText}>
                Load demo contact (00000-00000, cannot dial)
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : (
        contacts.map((g) => {
          const revealed = Boolean(revealedIds[g.id]);
          return (
            <View key={g.id} style={styles.card}>
              <View style={styles.contactTopRow}>
                <View style={styles.avatar}>
                  <Text style={styles.avatarText}>{initials(g.name)}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.contactName}>
                    {g.name}
                    {g.isSelf ? " (self)" : ""}
                  </Text>
                  <TouchableOpacity
                    onPress={() => toggleReveal(g.id)}
                    style={styles.phoneToggle}
                    accessibilityRole="button"
                    accessibilityLabel={
                      revealed ? "Hide phone number" : "Reveal full phone number"
                    }
                  >
                    <Text style={styles.contactSub}>
                      {revealed ? g.phone : maskPhoneNumber(g.phone)} • {g.relation}
                    </Text>
                    <Ionicons
                      name={revealed ? "eye-off-outline" : "eye-outline"}
                      size={14}
                      color={Colors.textSecondary}
                    />
                  </TouchableOpacity>
                </View>
                <Text style={styles.statusPill}>{g.status}</Text>
              </View>

              <View style={styles.actionRow}>
                <TouchableOpacity
                  onPress={() => void handleCallContact(g)}
                  style={styles.actionBtn}
                  accessibilityRole="button"
                  accessibilityLabel={`Call ${g.name}`}
                >
                  <Ionicons name="call-outline" size={16} color={Colors.primary} />
                  <Text style={styles.actionText}>Call</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => void handleTestWhatsApp(g)}
                  style={styles.actionBtn}
                  accessibilityRole="button"
                  accessibilityLabel={`Open WhatsApp for ${g.name}`}
                >
                  <Ionicons name="logo-whatsapp" size={16} color={Colors.primary} />
                  <Text style={styles.actionText}>WhatsApp</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => void handleTestSMS(g)}
                  style={styles.actionBtn}
                  accessibilityRole="button"
                  accessibilityLabel={`Test alert to ${g.name}. Sends a real SMS`}
                >
                  <Ionicons name="chatbox-outline" size={16} color={Colors.warning} />
                  <Text style={styles.actionText}>Real SMS</Text>
                </TouchableOpacity>
              </View>

              <View style={styles.manageRow}>
                {!g.isDemo ? (
                  <TouchableOpacity
                    onPress={() => openEditModal(g)}
                    style={styles.textLinkBtn}
                    accessibilityRole="button"
                    accessibilityLabel={`Edit ${g.name}`}
                  >
                    <Ionicons name="create-outline" size={15} color={Colors.textSecondary} />
                    <Text style={styles.textLinkLabel}>Edit</Text>
                  </TouchableOpacity>
                ) : null}
                <TouchableOpacity
                  onPress={() => handleRemoveContact(g.id, g.name)}
                  style={styles.textLinkBtn}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${g.name}`}
                >
                  <Ionicons name="trash-outline" size={15} color={Colors.emergency} />
                  <Text style={[styles.textLinkLabel, { color: Colors.emergency }]}>Remove</Text>
                </TouchableOpacity>
              </View>
            </View>
          );
        })
      )}

      {/* Add / Edit Contact Modal */}
      <Modal visible={modalVisible} transparent animationType="slide" onRequestClose={() => setModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>
              {editingId ? "Edit contact" : "Add emergency contact"}
            </Text>

            <Text style={styles.inputLabel}>Name</Text>
            <TextInput
              style={styles.input}
              value={nameInput}
              onChangeText={setNameInput}
              placeholder="Full name"
              placeholderTextColor={Colors.textSecondary}
            />

            <Text style={styles.inputLabel}>Phone number</Text>
            <TextInput
              style={styles.input}
              value={phoneInput}
              onChangeText={setPhoneInput}
              placeholder="+91 98765 43210"
              placeholderTextColor={Colors.textSecondary}
              keyboardType="phone-pad"
            />

            <Text style={styles.inputLabel}>Relation</Text>
            <TextInput
              style={styles.input}
              value={relationInput}
              onChangeText={setRelationInput}
              placeholder="Emergency Contact"
              placeholderTextColor={Colors.textSecondary}
            />

            <View style={styles.inlineRow}>
              <TouchableOpacity
                onPress={() => setModalVisible(false)}
                style={[styles.secondaryBtn, { flex: 1 }]}
              >
                <Text style={styles.secondaryBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => void handleSaveContact()}
                style={[styles.primaryBtn, { flex: 1 }]}
              >
                <Text style={styles.primaryBtnText}>Save</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
      <HandsFreeWizardModal
        visible={showHandsFreeWizard}
        onClose={() => setShowHandsFreeWizard(false)}
        initialTab="setup"
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: {
    paddingHorizontal: Spacing.lg,
    paddingTop: 52,
    paddingBottom: Spacing.xxl,
    gap: Spacing.md,
  },
  title: {
    color: Colors.textPrimary,
    fontSize: 24,
    fontWeight: "800",
    fontFamily: FontFamily.heading,
  },
  sub: { color: Colors.textSecondary, fontSize: 13, lineHeight: 18 },
  permissionCard: {
    flexDirection: "row",
    gap: Spacing.sm,
    backgroundColor: Colors.warningSoft,
    borderWidth: 1,
    borderColor: Colors.warningBorder,
    borderRadius: Radii.card,
    padding: Spacing.md,
  },
  handsFreeInfoCard: {
    flexDirection: "row",
    gap: Spacing.sm,
    backgroundColor: Colors.primarySoft,
    borderWidth: 1,
    borderColor: Colors.primaryBorder,
    borderRadius: Radii.card,
    padding: Spacing.md,
  },
  infoPrimaryBtn: {
    minHeight: TouchTarget.min,
    borderRadius: Radii.control,
    backgroundColor: Colors.primary,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: Spacing.md,
  },
  noticeCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.sm,
    backgroundColor: Colors.primarySoft,
    borderWidth: 1,
    borderColor: Colors.primaryBorder,
    borderRadius: Radii.card,
    padding: Spacing.md,
  },
  noticeText: { color: Colors.textPrimary, fontSize: 12, flex: 1 },
  card: {
    backgroundColor: Colors.surfaceMuted,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: Radii.card,
    padding: Spacing.lg,
    gap: Spacing.sm,
  },
  cardTitle: {
    color: Colors.textPrimary,
    fontSize: 15,
    fontWeight: "700",
    fontFamily: FontFamily.heading,
  },
  cardSub: { color: Colors.textSecondary, fontSize: 12, lineHeight: 17 },
  primaryBtn: {
    minHeight: TouchTarget.min,
    borderRadius: Radii.control,
    backgroundColor: Colors.primary,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: Spacing.xs,
    paddingHorizontal: Spacing.md,
  },
  primaryBtnText: { color: Colors.textOnPrimary, fontSize: 14, fontWeight: "800" },
  secondaryBtn: {
    minHeight: TouchTarget.min,
    borderRadius: Radii.control,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: Spacing.md,
  },
  secondaryBtnFull: {
    minHeight: TouchTarget.min,
    borderRadius: Radii.control,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.primaryBorder,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: Spacing.xs,
    paddingHorizontal: Spacing.md,
  },
  secondaryBtnText: { color: Colors.textPrimary, fontSize: 13, fontWeight: "700" },
  warnBtn: {
    minHeight: TouchTarget.min,
    borderRadius: Radii.control,
    backgroundColor: Colors.warning,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: Spacing.md,
  },
  warnBtnText: { color: Colors.background, fontSize: 13, fontWeight: "800" },
  disabled: { opacity: 0.45 },
  inlineRow: { flexDirection: "row", gap: Spacing.sm, marginTop: Spacing.xs },
  errorBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.xs,
    backgroundColor: Colors.warningSoft,
    borderRadius: Radii.control,
    padding: Spacing.sm,
  },
  errorText: { color: Colors.textPrimary, fontSize: 12, flex: 1 },
  inviteTokenBox: {
    backgroundColor: Colors.backgroundDeep,
    borderRadius: Radii.control,
    padding: Spacing.sm,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  inviteLabel: { color: Colors.textSecondary, fontSize: 11 },
  inviteValue: {
    color: Colors.primary,
    fontSize: 13,
    fontWeight: "700",
    fontFamily: FontFamily.mono,
    marginTop: 2,
  },
  acceptRow: { flexDirection: "row", gap: Spacing.sm },
  acceptInput: {
    flex: 1,
    minHeight: TouchTarget.min,
    backgroundColor: Colors.backgroundDeep,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: Radii.control,
    paddingHorizontal: Spacing.md,
    color: Colors.textPrimary,
    fontSize: 13,
  },
  acceptBtn: {
    minHeight: TouchTarget.min,
    minWidth: 76,
    borderRadius: Radii.control,
    backgroundColor: Colors.primary,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: Spacing.md,
  },
  acceptBtnText: { color: Colors.textOnPrimary, fontSize: 13, fontWeight: "800" },
  sectionHeader: {
    color: Colors.textPrimary,
    fontSize: 16,
    fontWeight: "700",
    fontFamily: FontFamily.heading,
    marginTop: Spacing.xs,
  },
  emptyCard: {
    backgroundColor: Colors.surfaceMuted,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: Radii.card,
    padding: Spacing.xl,
    alignItems: "center",
    gap: Spacing.sm,
  },
  contactTopRow: { flexDirection: "row", alignItems: "center", gap: Spacing.md },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.primaryBorder,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: { color: Colors.primary, fontSize: 15, fontWeight: "800" },
  contactName: { color: Colors.textPrimary, fontSize: 15, fontWeight: "700" },
  phoneToggle: { flexDirection: "row", alignItems: "center", gap: Spacing.xs, marginTop: 2 },
  contactSub: { color: Colors.textSecondary, fontSize: 12 },
  statusPill: {
    color: Colors.primary,
    backgroundColor: Colors.primarySoft,
    paddingHorizontal: Spacing.sm,
    paddingVertical: 3,
    borderRadius: Radii.pill,
    fontSize: 11,
    fontWeight: "700",
    overflow: "hidden",
  },
  actionRow: { flexDirection: "row", gap: Spacing.sm, marginTop: Spacing.xs },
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
  },
  actionText: { color: Colors.textPrimary, fontSize: 12, fontWeight: "700" },
  manageRow: { flexDirection: "row", justifyContent: "flex-end", gap: Spacing.lg },
  textLinkBtn: {
    minHeight: 36,
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.xs,
  },
  textLinkLabel: { color: Colors.textSecondary, fontSize: 12, fontWeight: "600" },
  modalOverlay: {
    flex: 1,
    backgroundColor: Colors.overlay,
    justifyContent: "center",
    alignItems: "center",
    padding: Spacing.lg,
  },
  modalCard: {
    width: "100%",
    maxWidth: 380,
    backgroundColor: Colors.surfaceMuted,
    borderRadius: Radii.modal,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: Spacing.xl,
    gap: Spacing.sm,
  },
  modalTitle: {
    color: Colors.textPrimary,
    fontSize: 18,
    fontWeight: "800",
    fontFamily: FontFamily.heading,
  },
  inputLabel: { color: Colors.textSecondary, fontSize: 12, fontWeight: "700", marginTop: Spacing.xs },
  input: {
    minHeight: TouchTarget.min,
    backgroundColor: Colors.backgroundDeep,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: Radii.control,
    paddingHorizontal: Spacing.md,
    color: Colors.textPrimary,
    fontSize: 14,
  },
});
