import AsyncStorage from "@react-native-async-storage/async-storage";
import { Linking, Platform, Share } from "react-native";
import { TrailPoint, calculateTrailDistanceKm } from "./location-trail";
import { validatePhoneInput, validateSafeText } from "../utils/validation";

export interface EmergencyContact {
  id: string;
  name: string;
  phone: string;
  relation: string;
  isSelf?: boolean;
  status: "Consented" | "Pending";
}

type ContactsListener = (contacts: EmergencyContact[]) => void;

const CONTACTS_STORAGE_KEY = "SHEILD_EMERGENCY_CONTACTS_V1";
const CONTACTS_SEEDED_KEY = "SHEILD_EMERGENCY_CONTACTS_SEEDED_V1";

export const DEFAULT_EMERGENCY_CONTACTS: EmergencyContact[] = [
  {
    id: "contact-bhagyesh",
    name: "Bhagyesh Bro",
    phone: "+919302266309",
    relation: "My Number",
    isSelf: true,
    status: "Consented",
  },
  {
    id: "contact-kushagra",
    name: "Kushagra Brother",
    phone: "+918435841607",
    relation: "Brother",
    isSelf: false,
    status: "Consented",
  },
];

/**
 * Normalizes a phone number into E.164 format (defaults 10-digit Indian numbers to +91).
 */
export function normalizePhoneNumber(rawInput: string): string {
  const trimmed = (rawInput || "").trim();
  if (!trimmed) return "";

  const hasPlus = trimmed.startsWith("+");
  const digits = trimmed.replace(/\D/g, "");
  if (!digits) return "";

  if (hasPlus) {
    return `+${digits}`;
  }
  if (digits.length === 11 && digits.startsWith("0")) {
    return `+91${digits.slice(1)}`;
  }
  if (digits.length === 10) {
    return `+91${digits}`;
  }
  if (digits.length === 12 && digits.startsWith("91")) {
    return `+${digits}`;
  }
  return `+${digits}`;
}

/**
 * Returns raw digits with country code (no '+') required by WhatsApp URL schemes.
 */
export function getWhatsAppDigits(phone: string): string {
  const normalized = normalizePhoneNumber(phone);
  return normalized.replace(/\D/g, "");
}

export function buildSOSBroadcastMessage(params: {
  latitude: number;
  longitude: number;
  incidentId?: string;
  isSosActive?: boolean;
  senderName?: string;
  locationTrail?: TrailPoint[];
}): string {
  const { latitude, longitude, incidentId, isSosActive, senderName, locationTrail } = params;
  const hasCoords =
    typeof latitude === "number" &&
    typeof longitude === "number" &&
    !isNaN(latitude) &&
    !isNaN(longitude);
  const mapLink = hasCoords ? `https://maps.google.com/?q=${latitude},${longitude}` : "GPS acquiring...";
  const trackLink = `https://citizensafety.app/track/${incidentId || "live-safe"}`;
  const header = isSosActive
    ? `🚨 EMERGENCY SOS ALERT${senderName ? ` from ${senderName}` : ""}!`
    : `🛡️ Citizen Safety Live Location${senderName ? ` (${senderName})` : ""}`;

  let traceSummary = "";
  if (Array.isArray(locationTrail) && locationTrail.length >= 2 && hasCoords) {
    const start = locationTrail[0];
    const distKm = calculateTrailDistanceKm(locationTrail);
    const routeUrl = `https://www.google.com/maps/dir/?api=1&origin=${start.latitude},${start.longitude}&destination=${latitude},${longitude}`;
    traceSummary = `\n🧭 Travelled Trace: ${distKm.toFixed(2)} km (${locationTrail.length} pts)\n🛣️ Path Link: ${routeUrl}`;
  } else if (Array.isArray(locationTrail) && locationTrail.length === 1 && hasCoords) {
    traceSummary = `\n🧭 Travelled Trace: Start point recorded`;
  }

  return (
    `${header}\n` +
    `Sharing my live GPS location and travelled path.\n` +
    `📍 Current Location: ${mapLink}` +
    `${traceSummary}\n` +
    `🔗 Incident/Track: ${trackLink}`
  );
}

/**
 * Opens WhatsApp directly to the target phone number with a pre-filled message.
 * Uses whatsapp://send?phone=... first, then https://wa.me/... before Share fallback.
 */
export async function sendWhatsAppToPhone(phone: string, message: string): Promise<"whatsapp" | "wa_me" | "share"> {
  const digits = getWhatsAppDigits(phone);
  if (!digits) {
    await Share.share({ message });
    return "share";
  }

  const encodedText = encodeURIComponent(message);
  const directUri = `whatsapp://send?phone=${digits}&text=${encodedText}`;
  const webUri = `https://wa.me/${digits}?text=${encodedText}`;

  try {
    await Linking.openURL(directUri);
    return "whatsapp";
  } catch {
    try {
      await Linking.openURL(webUri);
      return "wa_me";
    } catch {
      await Share.share({ message });
      return "share";
    }
  }
}

/**
 * Opens the native SMS composer pre-addressed to one or more contact numbers with message body.
 */
export async function sendSMSToPhones(phones: string[], message: string): Promise<"sms" | "sms_single" | "share"> {
  const cleaned = phones.map(normalizePhoneNumber).filter((p) => p.length >= 8);
  const encodedBody = encodeURIComponent(message);

  if (cleaned.length === 0) {
    const emptyUri = Platform.OS === "ios" ? `sms:&body=${encodedBody}` : `sms:?body=${encodedBody}`;
    try {
      await Linking.openURL(emptyUri);
      return "sms";
    } catch {
      await Share.share({ message });
      return "share";
    }
  }

  const separator = Platform.OS === "ios" ? ";" : ",";
  const recipients = cleaned.join(separator);
  const bodyJoiner = Platform.OS === "ios" ? "&body=" : "?body=";
  const multiUri = `sms:${recipients}${bodyJoiner}${encodedBody}`;

  try {
    await Linking.openURL(multiUri);
    return "sms";
  } catch {
    // Some Android OEM dialers reject comma-separated multi-recipient URIs; retry primary contact
    if (cleaned.length > 1) {
      try {
        await Linking.openURL(`sms:${cleaned[0]}${bodyJoiner}${encodedBody}`);
        return "sms_single";
      } catch {
        // fall through to Share
      }
    }
    await Share.share({ message });
    return "share";
  }
}

class EmergencyContactsService {
  private listeners: Set<ContactsListener> = new Set();
  private cache: EmergencyContact[] | null = null;

  private notify(contacts: EmergencyContact[]) {
    this.cache = [...contacts];
    this.listeners.forEach((cb) => cb([...contacts]));
  }

  /**
   * Subscribes to real-time contact additions, edits, and deletions across all screens.
   */
  public subscribe(listener: ContactsListener): () => void {
    this.listeners.add(listener);
    if (this.cache) {
      listener([...this.cache]);
    } else {
      this.getContacts().then((list) => listener([...list]));
    }
    return () => {
      this.listeners.delete(listener);
    };
  }

  public async getContacts(): Promise<EmergencyContact[]> {
    try {
      const [raw, seeded] = await Promise.all([
        AsyncStorage.getItem(CONTACTS_STORAGE_KEY),
        AsyncStorage.getItem(CONTACTS_SEEDED_KEY),
      ]);

      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && (parsed.length > 0 || seeded === "1")) {
          this.cache = parsed;
          return parsed;
        }
      }

      // First launch (or upgrading from old placeholder defaults): seed real contacts
      await AsyncStorage.setItem(CONTACTS_STORAGE_KEY, JSON.stringify(DEFAULT_EMERGENCY_CONTACTS));
      await AsyncStorage.setItem(CONTACTS_SEEDED_KEY, "1");
      this.cache = [...DEFAULT_EMERGENCY_CONTACTS];
      return [...DEFAULT_EMERGENCY_CONTACTS];
    } catch (err) {
      console.warn("[EmergencyContacts] Failed reading storage, returning defaults:", err);
      return [...DEFAULT_EMERGENCY_CONTACTS];
    }
  }

  public async saveContacts(contacts: EmergencyContact[]): Promise<EmergencyContact[]> {
    await AsyncStorage.setItem(CONTACTS_STORAGE_KEY, JSON.stringify(contacts));
    await AsyncStorage.setItem(CONTACTS_SEEDED_KEY, "1");
    this.notify(contacts);
    return contacts;
  }

  public async addContact(input: {
    name: string;
    phone: string;
    relation?: string;
    isSelf?: boolean;
  }): Promise<EmergencyContact[]> {
    const nameCheck = validateSafeText(input.name, "Contact name", { minLen: 1, maxLen: 80 });
    if (!nameCheck.valid) {
      throw new Error(nameCheck.error || "Contact name is required.");
    }
    const relationCheck = validateSafeText(input.relation || "Emergency Contact", "Relation", {
      minLen: 1,
      maxLen: 40,
    });
    if (!relationCheck.valid) {
      throw new Error(relationCheck.error || "Relation is invalid.");
    }
    const phoneCheck = validatePhoneInput(input.phone);
    if (!phoneCheck.valid) {
      throw new Error(phoneCheck.error || "Please enter a valid 10-digit mobile number.");
    }
    const normalizedPhone = phoneCheck.normalized;

    const current = await this.getContacts();
    const newContact: EmergencyContact = {
      id: `contact-${Date.now()}`,
      name: nameCheck.normalized,
      phone: normalizedPhone,
      relation: relationCheck.normalized,
      isSelf: !!input.isSelf,
      status: "Consented",
    };

    const updated = [...current, newContact];
    return this.saveContacts(updated);
  }

  public async updateContact(
    id: string,
    patch: Partial<Pick<EmergencyContact, "name" | "phone" | "relation" | "isSelf">>
  ): Promise<EmergencyContact[]> {
    const current = await this.getContacts();
    const updated = current.map((c) => {
      if (c.id !== id) return c;
      let nextPhone = c.phone;
      if (patch.phone !== undefined) {
        const phoneCheck = validatePhoneInput(patch.phone);
        if (!phoneCheck.valid) {
          throw new Error(phoneCheck.error || "Please enter a valid 10-digit mobile number.");
        }
        nextPhone = phoneCheck.normalized;
      }
      let nextName = c.name;
      if (patch.name !== undefined) {
        const nameCheck = validateSafeText(patch.name, "Contact name", { minLen: 1, maxLen: 80 });
        if (!nameCheck.valid) {
          throw new Error(nameCheck.error || "Contact name is invalid.");
        }
        nextName = nameCheck.normalized;
      }
      let nextRelation = c.relation;
      if (patch.relation !== undefined) {
        const relCheck = validateSafeText(patch.relation, "Relation", { minLen: 1, maxLen: 40 });
        if (!relCheck.valid) {
          throw new Error(relCheck.error || "Relation is invalid.");
        }
        nextRelation = relCheck.normalized;
      }
      return {
        ...c,
        name: nextName,
        phone: nextPhone,
        relation: nextRelation,
        isSelf: patch.isSelf !== undefined ? patch.isSelf : c.isSelf,
      };
    });
    return this.saveContacts(updated);
  }

  public async removeContact(id: string): Promise<EmergencyContact[]> {
    const current = await this.getContacts();
    const updated = current.filter((c) => c.id !== id);
    return this.saveContacts(updated);
  }

  public async resetToDefaults(): Promise<EmergencyContact[]> {
    return this.saveContacts([...DEFAULT_EMERGENCY_CONTACTS]);
  }
}

export const emergencyContactsService = new EmergencyContactsService();
