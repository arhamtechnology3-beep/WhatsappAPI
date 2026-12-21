import { recipeByName, REVIEW_REMINDER_TEMPLATE } from '@/lib/shopify/whatsapp-template-library'
import { extractMetaErrorCode, isMetaMarketingHoldCode } from '@/lib/whatsapp/format-error-message'

/** Meta: wait at least 24h before another marketing template after 131049. */
export const MARKETING_HOLD_MS = 24 * 60 * 60 * 1000

export function marketingHoldDeadline(now: Date = new Date()): string {
  return new Date(now.getTime() + MARKETING_HOLD_MS).toISOString()
}

/**
 * Keep the later of an existing hold and a fresh 24h window so a second
 * block does not shorten the pause.
 */
export function holdUntilAfterBlock(
  existing: string | null | undefined,
  now: Date = new Date(),
): string {
  const next = marketingHoldDeadline(now)
  if (!existing) return next
  const current = Date.parse(existing)
  if (!Number.isFinite(current)) return next
  return current > Date.parse(next) ? existing : next
}

/** A customer reply opens a service window, so the marketing pause ends. */
export function holdUntilAfterReply(): null {
  return null
}

export function isMarketingHoldActive(
  until: string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!until) return false
  const at = Date.parse(until)
  return Number.isFinite(at) && at > now.getTime()
}

/** Cart, browse, inquiry, and new-customer drips are marketing. Order shipment drips are not. */
export function sequenceTriggerIsMarketing(trigger: string | null | undefined): boolean {
  return (
    trigger === 'cart_abandoned' ||
    trigger === 'browse_abandoned' ||
    trigger === 'shopify_customer_created' ||
    trigger === 'visit_nudge' ||
    trigger === 'inquiry_no_purchase' ||
    trigger === 'offer_unlock_no_purchase'
  )
}

/**
 * Review request stays (utility, tied to the order). The reminder was
 * reclassified as marketing by Meta, and refill messages are marketing.
 */
export function followupStageRespectsMarketingHold(stage: string | null | undefined): boolean {
  return stage === 'review_reminder' || stage === 'refill' || stage === 'refill_followup'
}

/**
 * True for templates that count toward Meta's per-user marketing cap.
 * Order confirm / ship / delivered recipes stay false so those still send.
 */
export function isMarketingTemplateName(name: string | null | undefined): boolean {
  if (!name) return false
  if (name === REVIEW_REMINDER_TEMPLATE || /review_reminder/i.test(name)) return true
  const recipe = recipeByName(name)
  if (recipe) return recipe.category === 'MARKETING'
  return /cart_abandoned|cart_reminder|browse_abandoned|festival_broadcast|refill|shop_now_followup|visit_nudge/i.test(
    name,
  )
}

type HoldMessage = {
  sender_type: string
  status: string
  error_message?: string | null
  created_at: string
}

/** Inbox warning: active hold, or a hold-code failure in the last 24 hours. */
export function marketingHoldCodeForChat(
  messages: HoldMessage[],
  holdUntil: string | null | undefined,
  now: Date = new Date(),
): number | null {
  const latestFailed = [...messages]
    .reverse()
    .find(
      (m) =>
        (m.sender_type === 'bot' || m.sender_type === 'agent') &&
        m.status === 'failed' &&
        m.error_message,
    )
  const code = extractMetaErrorCode(latestFailed?.error_message)
  const recentHold =
    !!latestFailed &&
    code != null &&
    isMetaMarketingHoldCode(code) &&
    Number.isFinite(Date.parse(latestFailed.created_at)) &&
    now.getTime() - Date.parse(latestFailed.created_at) < MARKETING_HOLD_MS

  if (isMarketingHoldActive(holdUntil, now)) {
    return recentHold && code != null ? code : 131049
  }
  return recentHold && code != null ? code : null
}
