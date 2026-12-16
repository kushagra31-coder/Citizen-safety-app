export interface ValidationResult {
  valid: boolean;
  normalized: string;
  error?: string;
}

const CONTROL_CHAR_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;
const XSS_PATTERN_RE =
  /<\s*\/?\s*script|javascript\s*:|on(?:error|load|click|mouseover)\s*=|<\s*iframe|<\s*svg/i;
const SQLI_PATTERN_RE =
  /(?:;\s*--|;\s*(?:drop|delete|insert|update|alter|union|select|exec|execute|truncate)\b|\/\*|\*\/|\bunion\s+(?:all\s+)?select\b|['"]\s*(?:or|and)\s+['"0-9]+\s*=\s*['"0-9]+|\bor\s+1\s*=\s*1\b|--\s*$)/i;
const EMAIL_RE =
  /^(?!.*\.\.)[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,24}$/;
const PHONE_ALLOWED_RE = /^[+0-9()\s-]+$/;

const BLOCKED_DUMMY_PHONES = new Set([
  "0000000000",
  "1111111111",
  "2222222222",
  "3333333333",
  "4444444444",
  "5555555555",
  "6666666666",
  "7777777777",
  "8888888888",
  "9999999999",
  "1234567890",
  "0123456789",
]);

const DISPOSABLE_OR_TYPO_DOMAINS = new Set([
  "mailinator.com",
  "guerrillamail.com",
  "tempmail.com",
  "10minutemail.com",
  "yopmail.com",
  "gmail.con",
  "gamil.com",
  "gnail.com",
]);

export function containsInjectionOrScript(value: string): boolean {
  return CONTROL_CHAR_RE.test(value) || XSS_PATTERN_RE.test(value) || SQLI_PATTERN_RE.test(value);
}

export function validateSafeText(
  raw: string,
  fieldLabel: string,
  opts: { minLen?: number; maxLen?: number; allowEmpty?: boolean } = {}
): ValidationResult {
  const { minLen = 1, maxLen = 160, allowEmpty = false } = opts;
  if (containsInjectionOrScript(raw || "")) {
    return {
      valid: false,
      normalized: "",
      error: `${fieldLabel} contains disallowed characters or script/SQL patterns.`,
    };
  }
  const cleaned = (raw || "").replace(/\s+/g, " ").trim();
  if (!cleaned) {
    if (allowEmpty) return { valid: true, normalized: "" };
    return { valid: false, normalized: "", error: `${fieldLabel} is required.` };
  }
  if (cleaned.length < minLen) {
    return { valid: false, normalized: cleaned, error: `${fieldLabel} must be at least ${minLen} characters.` };
  }
  if (cleaned.length > maxLen) {
    return { valid: false, normalized: cleaned, error: `${fieldLabel} must be at most ${maxLen} characters.` };
  }
  return { valid: true, normalized: cleaned };
}

export function validateEmailInput(rawEmail: string): ValidationResult {
  const trimmed = (rawEmail || "").trim().toLowerCase();
  if (!trimmed) {
    return { valid: false, normalized: "", error: "Email address is required." };
  }
  if (containsInjectionOrScript(trimmed)) {
    return { valid: false, normalized: "", error: "Email contains disallowed characters." };
  }
  if (trimmed.length > 254 || !EMAIL_RE.test(trimmed)) {
    return { valid: false, normalized: trimmed, error: "Enter a valid email address (e.g. name@domain.com)." };
  }
  const domain = trimmed.split("@")[1] || "";
  if (DISPOSABLE_OR_TYPO_DOMAINS.has(domain)) {
    return {
      valid: false,
      normalized: trimmed,
      error: `Email domain "${domain}" looks disposable or mistyped. Use a real email address.`,
    };
  }
  return { valid: true, normalized: trimmed };
}

export function validatePhoneInput(rawPhone: string): ValidationResult {
  const trimmed = (rawPhone || "").trim();
  if (!trimmed) {
    return { valid: false, normalized: "", error: "Phone number is required." };
  }
  if (containsInjectionOrScript(trimmed) || !PHONE_ALLOWED_RE.test(trimmed)) {
    return {
      valid: false,
      normalized: "",
      error: "Phone number must contain only digits, spaces, hyphens, or leading +.",
    };
  }
  if (trimmed.indexOf("+", 1) !== -1) {
    return { valid: false, normalized: "", error: "Plus sign (+) is only allowed at the beginning." };
  }

  const digits = trimmed.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) {
    return {
      valid: false,
      normalized: "",
      error: "Enter a valid 10-digit mobile number or full international number (+country code).",
    };
  }

  const last10 = digits.slice(-10);
  if (BLOCKED_DUMMY_PHONES.has(last10)) {
    return { valid: false, normalized: "", error: "Please enter a real active phone number." };
  }

  let normalized = `+${digits}`;
  if (!trimmed.startsWith("+")) {
    if (digits.length === 11 && digits.startsWith("0")) {
      const local10 = digits.slice(1);
      if (!/^[6-9]\d{9}$/.test(local10)) {
        return { valid: false, normalized: "", error: "Indian mobile numbers must start with 6, 7, 8, or 9." };
      }
      normalized = `+91${local10}`;
    } else if (digits.length === 10) {
      if (!/^[6-9]\d{9}$/.test(digits)) {
        return {
          valid: false,
          normalized: "",
          error: "10-digit mobile numbers must start with 6, 7, 8, or 9 (or include country code +).",
        };
      }
      normalized = `+91${digits}`;
    }
  } else if (digits.startsWith("91") && digits.length === 12 && !/^[6-9]\d{9}$/.test(digits.slice(2))) {
    return { valid: false, normalized: "", error: "+91 mobile numbers must be 10 digits starting with 6, 7, 8, or 9." };
  }

  return { valid: true, normalized };
}
