import { normalizePhone, toMetaPhone } from '@/lib/whatsapp/phone-utils'

/** Hinglish templates read naturally as "Namaste ji!" when we have no real name. */
export const GREETING_FALLBACK = 'ji'

const PLACEHOLDER_NAMES = new Set([
  'customer',
  'shopify customer',
  'shopify buyer',
  'shopflo customer',
  'unknown',
  'unnamed',
  'there',
  'friend',
  'team',
  'store owner',
])

export function looksLikePhoneName(
  name?: string | null,
  phone?: string | null,
): boolean {
  const raw = String(name || '').trim()
  if (!raw) return true
  const digits = normalizePhone(raw)
  if (digits.length >= 8 && digits.length === raw.replace(/[\s+\-()]/g, '').length) {
    return true
  }
  const nameMeta = toMetaPhone(raw)
  const phoneMeta = toMetaPhone(phone)
  if (nameMeta && phoneMeta && nameMeta === phoneMeta) return true
  if (digits.length >= 10 && phoneMeta && phoneMeta.endsWith(digits.slice(-10))) {
    return true
  }
  return false
}

export function isPlaceholderCustomerName(
  name?: string | null,
  phone?: string | null,
): boolean {
  const raw = String(name || '').trim()
  if (!raw) return true
  if (PLACEHOLDER_NAMES.has(raw.toLowerCase())) return true
  return looksLikePhoneName(raw, phone)
}

/**
 * First name for WhatsApp {{customer_name}}. Never returns a phone number
 * or empty string (Meta rejects empty template params).
 */
export function greetingFirstName(
  name?: string | null,
  phone?: string | null,
): string {
  if (isPlaceholderCustomerName(name, phone)) return GREETING_FALLBACK
  const first = String(name || '')
    .trim()
    .split(/\s+/)[0]
    ?.replace(/[^\p{L}\p{M}.'-]/gu, '')
  if (!first || isPlaceholderCustomerName(first, phone)) return GREETING_FALLBACK
  return first
}

/** If a filled param is the contact phone / digits-only name, greet with "ji". */
export function sanitizeGreetingParam(
  value: string,
  phone?: string | null,
): string {
  const raw = String(value || '').trim()
  if (!raw) return GREETING_FALLBACK
  if (looksLikePhoneName(raw, phone) || isPlaceholderCustomerName(raw, phone)) {
    return greetingFirstName(raw, phone)
  }
  return raw
}
