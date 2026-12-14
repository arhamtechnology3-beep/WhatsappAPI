import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { verifyShopfloWebhookSecret } from './verify'

function req(headers: Record<string, string>): Request {
  return new Request('https://example.com/api/webhooks/shopflo', {
    method: 'POST',
    headers,
  })
}

describe('verifyShopfloWebhookSecret', () => {
  const originalSecret = process.env.SHOPFLO_WEBHOOK_SECRET
  const originalBypass = process.env.BYPASS_SIGNATURE_VERIFICATION

  beforeEach(() => {
    process.env.SHOPFLO_WEBHOOK_SECRET = 'test-shopflo-secret'
    process.env.BYPASS_SIGNATURE_VERIFICATION = 'true'
  })

  afterEach(() => {
    if (originalSecret === undefined) delete process.env.SHOPFLO_WEBHOOK_SECRET
    else process.env.SHOPFLO_WEBHOOK_SECRET = originalSecret
    if (originalBypass === undefined) delete process.env.BYPASS_SIGNATURE_VERIFICATION
    else process.env.BYPASS_SIGNATURE_VERIFICATION = originalBypass
  })

  it('does not honor BYPASS_SIGNATURE_VERIFICATION', () => {
    expect(verifyShopfloWebhookSecret(req({}))).toBe(false)
  })

  it('accepts X-ShopPass-Secret', () => {
    expect(
      verifyShopfloWebhookSecret(
        req({ 'x-shoppass-secret': 'test-shopflo-secret' }),
      ),
    ).toBe(true)
  })

  it('accepts Bearer Authorization', () => {
    expect(
      verifyShopfloWebhookSecret(
        req({ Authorization: 'Bearer test-shopflo-secret' }),
      ),
    ).toBe(true)
  })

  it('accepts x-api-key', () => {
    expect(
      verifyShopfloWebhookSecret(req({ 'x-api-key': 'test-shopflo-secret' })),
    ).toBe(true)
  })

  it('rejects wrong secret', () => {
    expect(
      verifyShopfloWebhookSecret(req({ 'x-shoppass-secret': 'nope' })),
    ).toBe(false)
  })

  it('rejects missing header', () => {
    expect(verifyShopfloWebhookSecret(req({}))).toBe(false)
  })

  it('rejects when env secret unset', () => {
    delete process.env.SHOPFLO_WEBHOOK_SECRET
    expect(
      verifyShopfloWebhookSecret(
        req({ 'x-shoppass-secret': 'test-shopflo-secret' }),
      ),
    ).toBe(false)
  })
})
