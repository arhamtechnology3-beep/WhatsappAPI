/**
 * Opted-in contacts with no purchase get the DF10 offer, then the combo
 * message one day later if they still have not ordered.
 *
 * These sends stay outside sequence steps because live drips are limited
 * to 3 steps. A contact still inside a drip waits until that drip ends.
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
import { isMarketingHoldActive, isMarketingTemplateName } from '@/lib/whatsapp/marketing-hold'
import { marketingCooldownUntil } from '@/lib/whatsapp/marketing-frequency'
import { hasWhatsAppPhone, toMetaPhone } from '@/lib/whatsapp/phone-utils'

export const CLOSER_SEND_BATCH = 25
const PAGE = 1000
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

export function closerContactEligible(opts: {
  hasPurchase: boolean
  dripInProgress: boolean
  marketingOptIn: boolean
  whatsappMarketingOptIn: boolean
  optedOut: boolean
  hasPhone: boolean
  ownerPhone: boolean
  holdActive: boolean
}): boolean {
  if (opts.hasPurchase || opts.dripInProgress || opts.optedOut) return false
  if (!(opts.marketingOptIn || opts.whatsappMarketingOptIn)) return false
  if (!opts.hasPhone || opts.ownerPhone || opts.holdActive) return false
  return true
}

async function fetchAll<T>(
  load: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const rows: T[] = []
  let from = 0
  while (true) {
    const { data, error } = await load(from, from + PAGE - 1)
    if (error) throw new Error(error.message)
    const batch = data ?? []
    rows.push(...batch)
    if (batch.length < PAGE) break
    from += PAGE
  }
  return rows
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

async function conversationIds(db: SupabaseClient, contactId: string): Promise<string[]> {
  const rows = await fetchAll<{ id: string }>((from, to) =>
    db.from('conversations').select('id').eq('contact_id', contactId).range(from, to),
  )
  return rows.map((row) => row.id)
}

async function sentTemplateAt(
  db: SupabaseClient,
  contactId: string,
  templateName: string,
): Promise<string | null> {
  const ids = await conversationIds(db, contactId)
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

async function lastMarketingAt(db: SupabaseClient, contactId: string): Promise<string | null> {
  const ids = await conversationIds(db, contactId)
  if (ids.length === 0) return null
  const { data } = await db
    .from('messages')
    .select('created_at, template_name')
    .in('conversation_id', ids)
    .eq('sender_type', 'bot')
    .not('template_name', 'is', null)
    .order('created_at', { ascending: false })
    .limit(200)
  for (const row of data ?? []) {
    if (isMarketingTemplateName(row.template_name)) return row.created_at
  }
  return null
}

async function purchaseContactIds(
  db: SupabaseClient,
  accountId: string,
  contacts: Array<{ id: string; phone: string | null; phone_normalized: string | null }>,
): Promise<Set<string>> {
  const buyers = new Set<string>()
  const phoneToContact = new Map<string, string>()
  for (const contact of contacts) {
    const phone = toMetaPhone(contact.phone_normalized || contact.phone)
    if (phone) phoneToContact.set(phone, contact.id)
  }

  const orders = await fetchAll<{ contact_id: string | null }>((from, to) =>
    db.from('shopify_orders').select('contact_id').eq('account_id', accountId).range(from, to),
  )
  for (const order of orders) {
    if (order.contact_id) buyers.add(order.contact_id)
  }

  const converted = await fetchAll<{ contact_id: string | null }>((from, to) =>
    db
      .from('shopify_recovery_tracking')
      .select('contact_id')
      .eq('account_id', accountId)
      .eq('status', 'converted')
      .range(from, to),
  )
  for (const row of converted) {
    if (row.contact_id) buyers.add(row.contact_id)
  }

  const recovered = await fetchAll<{ contact_id: string | null; customer_phone: string | null }>(
    (from, to) =>
      db
        .from('shopify_checkouts')
        .select('contact_id, customer_phone')
        .eq('account_id', accountId)
        .eq('status', 'recovered')
        .range(from, to),
  )
  for (const checkout of recovered) {
    if (checkout.contact_id) buyers.add(checkout.contact_id)
    const phone = toMetaPhone(checkout.customer_phone)
    const contactId = phone ? phoneToContact.get(phone) : undefined
    if (contactId) buyers.add(contactId)
  }

  return buyers
}

export async function sendNoPurchaseClosers(
  db: SupabaseClient,
  now: Date = new Date(),
): Promise<{ scanned: number; sent: number; skipped: number }> {
  if (shouldDeferOutsideIstWindow(now).defer) return { scanned: 0, sent: 0, skipped: 0 }

  const templateRows = await fetchAll<{ account_id: string | null }>((from, to) =>
    db
      .from('message_templates')
      .select('account_id')
      .in('name', [NO_PURCHASE_OFFER_TEMPLATE, NO_PURCHASE_COMBO_TEMPLATE])
      .range(from, to),
  )
  const accountIds = [...new Set(templateRows.map((row) => row.account_id).filter(Boolean))] as string[]
  if (accountIds.length === 0) return { scanned: 0, sent: 0, skipped: 0 }

  let scanned = 0
  let sent = 0
  let skipped = 0

  for (const accountId of accountIds) {
    if (sent >= CLOSER_SEND_BATCH) break
    if (shouldDeferOutsideIstWindow(now).defer) break

    const offerReady = await templateApproved(db, accountId, NO_PURCHASE_OFFER_TEMPLATE)
    const comboReady = await templateApproved(db, accountId, NO_PURCHASE_COMBO_TEMPLATE)
    if (!offerReady && !comboReady) continue

    const { data: account } = await db
      .from('accounts')
      .select('owner_user_id')
      .eq('id', accountId)
      .maybeSingle()
    const ownerUserId = account?.owner_user_id || accountId

    const contacts = await fetchAll<{
      id: string
      name: string | null
      phone: string | null
      phone_normalized: string | null
      marketing_opt_in: boolean | null
      whatsapp_marketing_opt_in: boolean | null
      marketing_opt_out_at: string | null
      marketing_hold_until: string | null
      created_at: string
    }>((from, to) =>
      db
        .from('contacts')
        .select(
          'id, name, phone, phone_normalized, marketing_opt_in, whatsapp_marketing_opt_in, marketing_opt_out_at, marketing_hold_until, created_at',
        )
        .eq('account_id', accountId)
        .order('created_at', { ascending: true })
        .range(from, to),
    )

    const buyers = await purchaseContactIds(db, accountId, contacts)
    const activeRows = await fetchAll<{ contact_id: string | null }>((from, to) =>
      db
        .from('shopify_recovery_tracking')
        .select('contact_id')
        .eq('account_id', accountId)
        .eq('status', 'in_progress')
        .range(from, to),
    )
    const inProgress = new Set(activeRows.map((row) => row.contact_id).filter(Boolean) as string[])

    for (const contact of contacts) {
      if (sent >= CLOSER_SEND_BATCH) break
      if (shouldDeferOutsideIstWindow(new Date()).defer) break
      scanned++

      const eligible = closerContactEligible({
        hasPurchase: buyers.has(contact.id),
        dripInProgress: inProgress.has(contact.id),
        marketingOptIn: !!contact.marketing_opt_in,
        whatsappMarketingOptIn: !!contact.whatsapp_marketing_opt_in,
        optedOut: !!contact.marketing_opt_out_at,
        hasPhone: hasWhatsAppPhone(contact.phone),
        ownerPhone: isStoreOwnerPhone(contact.phone),
        holdActive: isMarketingHoldActive(contact.marketing_hold_until, now),
      })
      if (!eligible) {
        skipped++
        continue
      }

      const [offerSentAt, comboSentAt, lastMarketing] = await Promise.all([
        sentTemplateAt(db, contact.id, NO_PURCHASE_OFFER_TEMPLATE),
        sentTemplateAt(db, contact.id, NO_PURCHASE_COMBO_TEMPLATE),
        lastMarketingAt(db, contact.id),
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
      if (next === 'offer' && !offerReady) {
        skipped++
        continue
      }
      if (next === 'combo' && !comboReady) {
        skipped++
        continue
      }

      const templateName =
        next === 'offer' ? NO_PURCHASE_OFFER_TEMPLATE : NO_PURCHASE_COMBO_TEMPLATE
      const conv = await findOrCreateConversation(db, {
        accountId,
        userId: ownerUserId,
        contactId: contact.id,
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
          contactId: contact.id,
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
  }

  return { scanned, sent, skipped }
}
