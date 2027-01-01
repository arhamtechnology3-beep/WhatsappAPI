/**
 * After a nudge drip finishes and the contact still has not purchased,
 * send the DF10 offer, then the combo message one day later.
 *
 * These sends stay outside sequence steps because live drips are limited
 * to 3 steps.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { engineSendTemplate } from '@/lib/automations/meta-send'
import { findOrCreateConversation } from '@/lib/inbox/find-or-create-conversation'
import { isStoreOwnerPhone } from '@/lib/shopify/owner-order-alert'
import { shouldDeferOutsideIstWindow } from '@/lib/shopify/send-window'
import {
  NO_PURCHASE_COMBO_TEMPLATE,
  NO_PURCHASE_OFFER_TEMPLATE,
  recipeByName,
} from '@/lib/shopify/whatsapp-template-library'
import { greetingFirstName } from '@/lib/whatsapp/greeting-name'
import { isMarketingHoldActive } from '@/lib/whatsapp/marketing-hold'
import {
  lastMarketingAttemptAt,
  marketingCooldownUntil,
} from '@/lib/whatsapp/marketing-frequency'
import { hasWhatsAppPhone } from '@/lib/whatsapp/phone-utils'

export const CLOSER_SEQUENCE_TRIGGERS = [
  'cart_abandoned',
  'browse_abandoned',
  'shopify_customer_created',
  'inquiry_no_purchase',
  'offer_unlock_no_purchase',
] as const

export const CLOSER_LOOKBACK_DAYS = 14
export const CLOSER_SEND_BATCH = 25
const DAY_MS = 24 * 60 * 60 * 1000

export function nextCloserTemplate(opts: {
  offerSentAt: string | null
  comboSentAt: string | null
  now?: Date
}): 'offer' | 'combo' | null {
  if (opts.comboSentAt) return null
  const now = opts.now ?? new Date()
  if (!opts.offerSentAt) return 'offer'
  const sent = Date.parse(opts.offerSentAt)
  if (!Number.isFinite(sent)) return null
  return now.getTime() - sent >= DAY_MS ? 'combo' : null
}

async function templateApproved(
  db: SupabaseClient,
  accountId: string,
  name: string,
): Promise<boolean> {
  const { data } = await db
    .from('message_templates')
    .select('status')
    .eq('account_id', accountId)
    .eq('name', name)
    .maybeSingle()
  return String(data?.status || '').toUpperCase() === 'APPROVED'
}

async function sentTemplateAt(
  db: SupabaseClient,
  contactId: string,
  templateName: string,
): Promise<string | null> {
  const { data: convs } = await db
    .from('conversations')
    .select('id')
    .eq('contact_id', contactId)
  const ids = (convs ?? []).map((row) => row.id)
  if (ids.length === 0) return null
  const { data } = await db
    .from('messages')
    .select('created_at')
    .in('conversation_id', ids)
    .eq('template_name', templateName)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  return data?.created_at ?? null
}

export async function sendNoPurchaseClosers(
  db: SupabaseClient,
  now: Date = new Date(),
): Promise<{ scanned: number; sent: number; skipped: number }> {
  const windowDecision = shouldDeferOutsideIstWindow(now)
  if (windowDecision.defer) return { scanned: 0, sent: 0, skipped: 0 }

  const since = new Date(now.getTime() - CLOSER_LOOKBACK_DAYS * DAY_MS).toISOString()
  const { data: sequences } = await db
    .from('shopify_automation_sequences')
    .select('id, account_id, trigger_type')
    .eq('is_active', true)
    .in('trigger_type', [...CLOSER_SEQUENCE_TRIGGERS])

  const sequenceIds = (sequences ?? []).map((row) => row.id)
  if (sequenceIds.length === 0) return { scanned: 0, sent: 0, skipped: 0 }

  const accountBySequence = new Map(
    (sequences ?? []).map((row) => [row.id, row.account_id as string]),
  )

  const { data: completed } = await db
    .from('shopify_recovery_tracking')
    .select('id, contact_id, sequence_id, updated_at')
    .eq('status', 'completed')
    .in('sequence_id', sequenceIds)
    .gte('updated_at', since)
    .order('updated_at', { ascending: false })
    .limit(200)

  const latestByContact = new Map<string, (typeof completed extends (infer T)[] | null ? T : never)>()
  for (const row of completed ?? []) {
    if (!latestByContact.has(row.contact_id)) latestByContact.set(row.contact_id, row)
  }

  let sent = 0
  let skipped = 0
  for (const tracking of latestByContact.values()) {
    if (sent >= CLOSER_SEND_BATCH) break
    const accountId = accountBySequence.get(tracking.sequence_id)
    if (!accountId) {
      skipped++
      continue
    }

    const [{ data: contact }, { data: order }, { data: activeDrip }] = await Promise.all([
      db
        .from('contacts')
        .select('name, phone, marketing_opt_in, whatsapp_marketing_opt_in, marketing_opt_out_at, marketing_hold_until')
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

    if (
      order ||
      activeDrip ||
      !contact ||
      contact.marketing_opt_out_at ||
      !(contact.whatsapp_marketing_opt_in || contact.marketing_opt_in) ||
      !hasWhatsAppPhone(contact.phone) ||
      isStoreOwnerPhone(contact.phone) ||
      isMarketingHoldActive(contact.marketing_hold_until, now)
    ) {
      skipped++
      continue
    }

    const [offerSentAt, comboSentAt, lastMarketing] = await Promise.all([
      sentTemplateAt(db, tracking.contact_id, NO_PURCHASE_OFFER_TEMPLATE),
      sentTemplateAt(db, tracking.contact_id, NO_PURCHASE_COMBO_TEMPLATE),
      lastMarketingAttemptAt(db, tracking.contact_id),
    ])
    if (lastMarketing && marketingCooldownUntil(lastMarketing, now)) {
      skipped++
      continue
    }

    const next = nextCloserTemplate({ offerSentAt, comboSentAt, now })
    if (!next) {
      skipped++
      continue
    }
    const templateName =
      next === 'offer' ? NO_PURCHASE_OFFER_TEMPLATE : NO_PURCHASE_COMBO_TEMPLATE
    if (!(await templateApproved(db, accountId, templateName))) {
      skipped++
      continue
    }

    const { data: account } = await db
      .from('accounts')
      .select('owner_user_id')
      .eq('id', accountId)
      .maybeSingle()
    const ownerUserId = account?.owner_user_id || accountId
    const conv = await findOrCreateConversation(db, {
      accountId,
      userId: ownerUserId,
      contactId: tracking.contact_id,
    })
    if (!conv) {
      skipped++
      continue
    }

    try {
      await engineSendTemplate({
        accountId,
        userId: ownerUserId,
        conversationId: conv.id,
        contactId: tracking.contact_id,
        templateName,
        params: [greetingFirstName(contact.name, contact.phone)],
        headerMediaUrl: recipeByName(templateName)?.header_media_url,
      })
      sent++
    } catch (err) {
      console.error('[no-purchase-closer] send failed:', err)
      skipped++
    }
  }

  return { scanned: latestByContact.size, sent, skipped }
}
