/**
 * Re-open a finished nudge drip so a contact who still has not purchased
 * gets the DF10 offer, then the combo message, one day apart.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { NO_PURCHASE_OFFER_TEMPLATE } from '@/lib/shopify/whatsapp-template-library'
import { shouldDeferOutsideIstWindow } from '@/lib/shopify/send-window'

export const CLOSER_SEQUENCE_TRIGGERS = [
  'cart_abandoned',
  'browse_abandoned',
  'shopify_customer_created',
  'inquiry_no_purchase',
  'offer_unlock_no_purchase',
] as const

export const CLOSER_LOOKBACK_DAYS = 14
export const CLOSER_REOPEN_BATCH = 25

export function closerOfferStepOrder(
  steps: { step_order: number; template_name: string }[],
): number | null {
  const offer = steps.find((step) => step.template_name === NO_PURCHASE_OFFER_TEMPLATE)
  return offer ? offer.step_order : null
}

export function shouldReopenNoPurchaseCloser(opts: {
  status: string
  currentStep: number
  offerStepOrder: number | null
  updatedAt: string | null | undefined
  hasOrder: boolean
  hasConsent: boolean
  optedOut: boolean
  inOtherDrip: boolean
  now?: Date
  lookbackDays?: number
}): boolean {
  if (opts.status !== 'completed') return false
  if (opts.offerStepOrder == null) return false
  if (opts.currentStep >= opts.offerStepOrder) return false
  if (opts.hasOrder || opts.optedOut || !opts.hasConsent || opts.inOtherDrip) return false
  if (!opts.updatedAt) return false
  const updated = Date.parse(opts.updatedAt)
  if (!Number.isFinite(updated)) return false
  const now = opts.now ?? new Date()
  const lookbackMs = (opts.lookbackDays ?? CLOSER_LOOKBACK_DAYS) * 24 * 60 * 60 * 1000
  return now.getTime() - updated <= lookbackMs
}

function nextCloserSendAt(now: Date): string {
  const windowDecision = shouldDeferOutsideIstWindow(now)
  return windowDecision.defer ? windowDecision.nextAt.toISOString() : now.toISOString()
}

export async function reopenNoPurchaseClosers(
  db: SupabaseClient,
  now: Date = new Date(),
): Promise<{ scanned: number; reopened: number }> {
  const since = new Date(now.getTime() - CLOSER_LOOKBACK_DAYS * 24 * 60 * 60 * 1000).toISOString()
  const { data: sequences } = await db
    .from('shopify_automation_sequences')
    .select('id, trigger_type')
    .eq('is_active', true)
    .in('trigger_type', [...CLOSER_SEQUENCE_TRIGGERS])

  const sequenceIds = (sequences ?? []).map((row) => row.id)
  if (sequenceIds.length === 0) return { scanned: 0, reopened: 0 }

  const { data: steps } = await db
    .from('shopify_automation_sequence_steps')
    .select('sequence_id, step_order, template_name')
    .in('sequence_id', sequenceIds)

  const offerStepBySequence = new Map<string, number>()
  for (const sequenceId of sequenceIds) {
    const order = closerOfferStepOrder(
      (steps ?? []).filter((step) => step.sequence_id === sequenceId),
    )
    if (order != null) offerStepBySequence.set(sequenceId, order)
  }

  const { data: completed } = await db
    .from('shopify_recovery_tracking')
    .select('id, account_id, contact_id, sequence_id, status, current_step, updated_at')
    .eq('status', 'completed')
    .in('sequence_id', [...offerStepBySequence.keys()])
    .gte('updated_at', since)
    .order('updated_at', { ascending: true })
    .limit(200)

  let reopened = 0
  for (const tracking of completed ?? []) {
    if (reopened >= CLOSER_REOPEN_BATCH) break
    const offerStepOrder = offerStepBySequence.get(tracking.sequence_id) ?? null

    const [{ data: contact }, { data: order }, { data: otherDrip }] = await Promise.all([
      db
        .from('contacts')
        .select('marketing_opt_in, whatsapp_marketing_opt_in, marketing_opt_out_at')
        .eq('id', tracking.contact_id)
        .maybeSingle(),
      db
        .from('shopify_orders')
        .select('id')
        .eq('contact_id', tracking.contact_id)
        .limit(1)
        .maybeSingle(),
      db
        .from('shopify_recovery_tracking')
        .select('id')
        .eq('contact_id', tracking.contact_id)
        .eq('status', 'in_progress')
        .limit(1)
        .maybeSingle(),
    ])

    const eligible = shouldReopenNoPurchaseCloser({
      status: tracking.status,
      currentStep: tracking.current_step,
      offerStepOrder,
      updatedAt: tracking.updated_at,
      hasOrder: !!order,
      hasConsent: !!(contact?.whatsapp_marketing_opt_in || contact?.marketing_opt_in),
      optedOut: !!contact?.marketing_opt_out_at,
      inOtherDrip: !!otherDrip,
      now,
    })
    if (!eligible || offerStepOrder == null) continue

    const { error } = await db
      .from('shopify_recovery_tracking')
      .update({
        status: 'in_progress',
        current_step: offerStepOrder,
        next_send_at: nextCloserSendAt(now),
        updated_at: now.toISOString(),
      })
      .eq('id', tracking.id)
      .eq('status', 'completed')
    if (!error) reopened++
  }

  return { scanned: completed?.length ?? 0, reopened }
}
