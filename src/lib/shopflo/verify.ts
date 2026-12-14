import crypto from 'node:crypto'

/**
 * Shared-secret auth for Shop Pass / Shopflo webhooks.
 * Accepts X-ShopPass-Secret, X-Shopflo-Secret, x-api-key, or Bearer token.
 * Unset SHOPFLO_WEBHOOK_SECRET rejects every call (same posture as courier).
 */
export function verifyShopfloWebhookSecret(
  request: Request,
  expected = process.env.SHOPFLO_WEBHOOK_SECRET?.trim(),
): boolean {
  if (process.env.BYPASS_SIGNATURE_VERIFICATION === 'true') {
    console.warn(
      '[shopflo-webhook] WARNING: secret verification bypassed via BYPASS_SIGNATURE_VERIFICATION=true',
    )
    return true
  }

  if (!expected) {
    console.error(
      '[shopflo-webhook] SHOPFLO_WEBHOOK_SECRET is not set — rejecting webhook',
    )
    return false
  }

  const candidates = [
    request.headers.get('x-shoppass-secret'),
    request.headers.get('x-shopflo-secret'),
    request.headers.get('x-api-key'),
    bearerToken(request.headers.get('authorization')),
  ].filter((v): v is string => !!v && v.trim().length > 0)

  return candidates.some((value) => safeEqual(value.trim(), expected))
}

function bearerToken(header: string | null): string | null {
  if (!header) return null
  const m = header.match(/^Bearer\s+(.+)$/i)
  return m?.[1]?.trim() || null
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a)
  const bufB = Buffer.from(b)
  if (bufA.length !== bufB.length) return false
  return crypto.timingSafeEqual(bufA, bufB)
}
