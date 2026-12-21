import { describe, expect, it } from 'vitest'
import {
  cartRecoveryExemptFromDailyCap,
  marketingCooldownUntil,
} from './marketing-frequency'

describe('marketing frequency', () => {
  it('keeps abandoned-cart recovery off the 1-per-day cap', () => {
    expect(cartRecoveryExemptFromDailyCap('cart_abandoned')).toBe(true)
    expect(cartRecoveryExemptFromDailyCap('inquiry_no_purchase')).toBe(false)
    expect(cartRecoveryExemptFromDailyCap('browse_abandoned')).toBe(false)
  })

  it('returns the cooldown end when the last marketing send is inside 24h', () => {
    const now = new Date('2026-12-21T12:00:00.000Z')
    expect(marketingCooldownUntil('2026-12-21T04:00:00.000Z', now)).toBe(
      '2026-12-22T04:00:00.000Z',
    )
    expect(marketingCooldownUntil('2026-12-20T11:00:00.000Z', now)).toBeNull()
  })
})
