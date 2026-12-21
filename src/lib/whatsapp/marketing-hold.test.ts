import { describe, expect, it } from 'vitest'
import {
  followupStageRespectsMarketingHold,
  holdUntilAfterBlock,
  holdUntilAfterReply,
  isMarketingHoldActive,
  isMarketingTemplateName,
  marketingHoldCodeForChat,
  MARKETING_HOLD_MS,
  sequenceTriggerIsMarketing,
} from './marketing-hold'

const now = new Date('2026-10-22T12:00:00.000Z')

describe('marketing hold window', () => {
  it('sets a 24 hour pause after a block and does not shorten a longer one', () => {
    const until = holdUntilAfterBlock(null, now)
    expect(Date.parse(until) - now.getTime()).toBe(MARKETING_HOLD_MS)
    const later = new Date(now.getTime() + 48 * 60 * 60 * 1000).toISOString()
    expect(holdUntilAfterBlock(later, now)).toBe(later)
  })

  it('clears the pause when the customer replies', () => {
    expect(holdUntilAfterReply()).toBeNull()
    expect(isMarketingHoldActive(null, now)).toBe(false)
    expect(isMarketingHoldActive(holdUntilAfterBlock(null, now), now)).toBe(true)
    expect(
      isMarketingHoldActive(new Date(now.getTime() - 1000).toISOString(), now),
    ).toBe(false)
  })
})

describe('what the pause covers', () => {
  it('pauses marketing templates and leaves order utility alone', () => {
    expect(isMarketingTemplateName('wacrm_cart_abandoned_v4')).toBe(true)
    expect(isMarketingTemplateName('wacrm_review_reminder_v1')).toBe(true)
    expect(isMarketingTemplateName('wacrm_refill_reminder_v1')).toBe(true)
    expect(isMarketingTemplateName('wacrm_festival_broadcast_v2')).toBe(true)
    expect(isMarketingTemplateName('wacrm_order_confirmed_v3')).toBe(false)
    expect(isMarketingTemplateName('wacrm_order_delivered_v2')).toBe(false)
    expect(isMarketingTemplateName('wacrm_review_request_v1')).toBe(false)
  })

  it('pauses cart drips and marketing follow-ups, not the review request', () => {
    expect(sequenceTriggerIsMarketing('cart_abandoned')).toBe(true)
    expect(sequenceTriggerIsMarketing('browse_abandoned')).toBe(true)
    expect(sequenceTriggerIsMarketing('inquiry_no_purchase')).toBe(true)
    expect(sequenceTriggerIsMarketing('order_delivered')).toBe(false)
    expect(followupStageRespectsMarketingHold('review_reminder')).toBe(true)
    expect(followupStageRespectsMarketingHold('refill')).toBe(true)
    expect(followupStageRespectsMarketingHold('review_request')).toBe(false)
  })
})

describe('marketingHoldCodeForChat', () => {
  it('shows the code from a recent failed send even before the column is set', () => {
    const code = marketingHoldCodeForChat(
      [
        {
          sender_type: 'bot',
          status: 'failed',
          error_message: '#131049 This message was not delivered to maintain healthy ecosystem engagement.',
          created_at: new Date(now.getTime() - 60 * 60 * 1000).toISOString(),
        },
      ],
      null,
      now,
    )
    expect(code).toBe(131049)
  })

  it('hides a failure older than 24 hours when there is no active hold', () => {
    expect(
      marketingHoldCodeForChat(
        [
          {
            sender_type: 'bot',
            status: 'failed',
            error_message: '#131049 withheld',
            created_at: new Date(now.getTime() - MARKETING_HOLD_MS - 1000).toISOString(),
          },
        ],
        null,
        now,
      ),
    ).toBeNull()
  })
})
