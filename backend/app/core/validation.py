"""Strict input validation and anti-injection/OSINT sanitization helpers."""

from __future__ import annotations

import re

_CONTROL_CHAR_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_XSS_PATTERN_RE = re.compile(
    r"<\s*/?\s*script|javascript\s*:|on(?:error|load|click|mouseover)\s*=|<\s*iframe|<\s*svg",
    re.IGNORECASE,
)
_SQLI_PATTERN_RE = re.compile(
    r"(?:;\s*--|;\s*(?:drop|delete|insert|update|alter|union|select|exec|execute|truncate)\b"
    r"|/\*|\*/|\bunion\s+(?:all\s+)?select\b"
    r"|['\"]\s*(?:or|and)\s+['\"0-9]+\s*=\s*['\"0-9]+"
    r"|\bor\s+1\s*=\s*1\b"
    r"|--\s*$)",
    re.IGNORECASE,
)
_EMAIL_RE = re.compile(
    r"^(?!.*\.\.)[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@"
    r"(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,24}$"
)
_PHONE_CHARS_RE = re.compile(r"^[+0-9()\s-]+$")
_URL_TOKEN_RE = re.compile(r"^[A-Za-z0-9_-]{32,200}$")
_REPEATED_DUMMY_DIGITS = {"00000000", "11111111", "1234567890", "0123456789"}


def assert_safe_payload(value: str, field_name: str) -> str:
    """Reject control characters, SQL injection tokens, and XSS script payloads."""
    if _CONTROL_CHAR_RE.search(value):
        raise ValueError(f"{field_name} contains invalid control characters")
    if _XSS_PATTERN_RE.search(value):
        raise ValueError(f"{field_name} contains disallowed script content")
    if _SQLI_PATTERN_RE.search(value):
        raise ValueError(f"{field_name} contains disallowed SQL syntax")
    return value


def validate_safe_text(
    value: str,
    field_name: str,
    *,
    min_len: int = 1,
    max_len: int = 160,
    allow_empty: bool = False,
) -> str:
    """Trim, collapse control whitespace, enforce bounds, and block injection payloads."""
    if not isinstance(value, str):
        raise ValueError(f"{field_name} must be a string")
    assert_safe_payload(value, field_name)
    cleaned = re.sub(r"\s+", " ", value).strip()
    if not cleaned:
        if allow_empty:
            return ""
        raise ValueError(f"{field_name} cannot be blank")
    if len(cleaned) < min_len:
        raise ValueError(f"{field_name} must be at least {min_len} characters")
    if len(cleaned) > max_len:
        raise ValueError(f"{field_name} must be at most {max_len} characters")
    return cleaned


def validate_email(value: str) -> str:
    """Validate strict RFC-aligned email format and reject injection characters."""
    if not isinstance(value, str):
        raise ValueError("email must be a string")
    assert_safe_payload(value, "email")
    cleaned = value.strip().lower()
    if len(cleaned) > 254 or not _EMAIL_RE.fullmatch(cleaned):
        raise ValueError("Please enter a valid email address")
    return cleaned


def validate_phone_number(value: str, *, min_digits: int = 8, max_digits: int = 15) -> str:
    """Validate phone format, reject non-phone characters/SQLi, and normalize to +E.164."""
    if not isinstance(value, str):
        raise ValueError("phone_number must be a string")
    assert_safe_payload(value, "phone_number")
    cleaned = value.strip()
    if not cleaned or not _PHONE_CHARS_RE.fullmatch(cleaned):
        raise ValueError("Phone number may contain only digits, +, spaces, hyphens, and parentheses")
    if "+" in cleaned[1:]:
        raise ValueError("Plus sign (+) is only allowed at the start of a phone number")

    digits = re.sub(r"\D", "", cleaned)
    if len(digits) < min_digits or len(digits) > max_digits:
        raise ValueError(f"Phone number must contain between {min_digits} and {max_digits} digits")
    if any(seq in digits for seq in _REPEATED_DUMMY_DIGITS):
        raise ValueError("Please enter a real phone number")

    if cleaned.startswith("+"):
        return f"+{digits}"
    if len(digits) == 11 and digits.startswith("0"):
        return f"+91{digits[1:]}"
    if len(digits) == 10:
        if digits[0] not in "6789":
            raise ValueError("10-digit Indian mobile numbers must start with 6, 7, 8, or 9 (or include country code +)")
        return f"+91{digits}"
    return f"+{digits}"


def validate_invite_token(value: str) -> str:
    """Ensure guardian invite token is a strict URL-safe base64 token."""
    cleaned = value.strip()
    if not _URL_TOKEN_RE.fullmatch(cleaned):
        raise ValueError("Invalid guardian invite token format")
    return cleaned


def mask_phone_number(phone: str | None) -> str | None:
    """Mask phone numbers for anti-OSINT API responses while keeping the last 4 digits."""
    if not phone:
        return None
    digits = re.sub(r"\D", "", phone)
    if len(digits) < 4:
        return None
    return f"••••{digits[-4:]}"
