import { describe, expect, it } from 'vitest'
import {
  closerOfferStepOrder,
  shouldReopenNoPurchaseCloser,
} from './no-purchase-closer'

const now = new Date('2027-01-01T12:00:00.000Z')

describe('no-purchase closer', () => {
  it('finds the offer step on a drip', () => {
    expect(
      closerOfferStepOrder([
        { step_order: 1, template_name: 'wacrm_browse_abandoned_v2' },
        { step_order: 2, template_name: 'wacrm_no_purchase_offer_v1' },
        { step_order: 3, template_name: 'wacrm_no_purchase_combo_v1' },
      ]),
    ).toBe(2)
  })

  it('reopens a recent completed drip only when the contact still has not purchased', () => {
    const base = {
      status: 'completed',
      currentStep: 3,
      offerStepOrder: 4,
      updatedAt: '2026-12-30T12:00:00.000Z',
      hasOrder: false,
      hasConsent: true,
      optedOut: false,
      inOtherDrip: false,
      now,
    }
    expect(shouldReopenNoPurchaseCloser(base)).toBe(true)
    expect(shouldReopenNoPurchaseCloser({ ...base, hasOrder: true })).toBe(false)
    expect(shouldReopenNoPurchaseCloser({ ...base, currentStep: 4 })).toBe(false)
    expect(shouldReopenNoPurchaseCloser({ ...base, updatedAt: '2026-12-01T12:00:00.000Z' })).toBe(false)
  })
})
