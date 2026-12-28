import type { SupabaseClient } from '@supabase/supabase-js'
import {
  getShopifyAccountContext,
  matchOrCreateShopifyContact,
  createOrUpdateShopifyDeal,
  initializeCheckoutRecoverySequence,
  moveDealToStageName,
} from '@/lib/shopify/shopify-helper'
import { paidCartShouldNotNudge } from '@/lib/shopify/checkout-already-paid'
import { orderCoversCheckout } from '@/lib/shopify/recovery-conversion'
import { toCustomerStoreUrl } from '@/lib/shopify/storefront-url'
import { hasWhatsAppPhone } from '@/lib/whatsapp/phone-utils'
import {
  isBrowseRecoveryEvent,
  isCartRecoveryEvent,
  isOrderCompletedEvent,
  mapShopfloEvent,
  type ShopfloMappedEvent,
} from './map-event'
import { tagShopfloContact } from './tag'

export type ProcessShopfloResult = {
  ok: boolean
  skipped?: boolean
  reason?: string
  eventName?: string
  contactId?: string
  checkoutId?: string
}

async function resolveAccount(
  supabase: SupabaseClient,
  event: ShopfloMappedEvent,
  requestShopDomain: string | null,
) {
  const domain =
    requestShopDomain ||
    event.shopDomainHint ||
    process.env.SHOPIFY_STORE_DOMAIN?.trim() ||
    null
  return getShopifyAccountContext(supabase, domain)
}

function contactHasMarketingConsent(contact: {
  marketing_opt_in?: boolean | null
  whatsapp_marketing_opt_in?: boolean | null
  marketing_opt_out_at?: string | null
}): boolean {
  if (contact.marketing_opt_out_at) return false
  return !!(contact.marketing_opt_in || contact.whatsapp_marketing_opt_in)
}

function recoveryCheckoutId(event: ShopfloMappedEvent): string | null {
  if (event.shopifyCheckoutId) return event.shopifyCheckoutId
  if (event.cartToken) return `shopflo:${event.cartToken}`
  if (event.sessionId) return `shopflo:session:${event.sessionId}`
  return null
}

/**
 * Ingest one Shopflo webhook payload.
 * Rule: phone required → upsert contact; browse and cart events also
 * feed the existing WhatsApp recovery sequences.
 */
export async function processShopfloWebhookPayload(
  supabase: SupabaseClient,
  rawPayload: unknown,
  opts?: { shopDomainHeader?: string | null },
): Promise<ProcessShopfloResult> {
  const event = mapShopfloEvent(rawPayload)
  if (!event) {
    return { ok: true, skipped: true, reason: 'invalid_payload' }
  }

  if (!event.phone?.trim()) {
    return {
      ok: true,
      skipped: true,
      reason: 'no_phone',
      eventName: event.eventName,
    }
  }
  if (!hasWhatsAppPhone(event.phone)) {
    return {
      ok: true,
      skipped: true,
      reason: 'invalid_phone',
      eventName: event.eventName,
    }
  }

  const { accountId, userId } = await resolveAccount(
    supabase,
    event,
    opts?.shopDomainHeader ?? null,
  )

  // Shop Pass sends consent on userData.marketingConsent. Do not invent opt-in.
  const marketingOptIn = event.marketingConsent === true

  const contact = await matchOrCreateShopifyContact(supabase, accountId, userId, {
    email: event.email,
    phone: event.phone,
    first_name: event.firstName,
    last_name: event.lastName,
    marketing_opt_in: marketingOptIn,
  })

  if (!contact) {
    return {
      ok: true,
      skipped: true,
      reason: 'contact_unresolved',
      eventName: event.eventName,
    }
  }

  try {
    await tagShopfloContact(supabase, accountId, userId, contact.id)
  } catch (err) {
    console.warn(
      '[shopflo-webhook] tag failed:',
      err instanceof Error ? err.message : err,
    )
  }

  const cartNeedsItems =
    event.eventName === 'checkout_clicked' ||
    event.eventName === 'added_to_cart_ui' ||
    event.eventName === 'added_to_cart'
  if (isCartRecoveryEvent(event.eventName) && (!cartNeedsItems || event.lineItems.length > 0)) {
    const checkoutResult = await upsertAbandonedCheckout(
      supabase,
      accountId,
      userId,
      contact,
      event,
    )
    await logWebhook(supabase, accountId, event, 'success')
    return {
      ok: true,
      eventName: event.eventName,
      contactId: contact.id,
      checkoutId: checkoutResult.checkoutId || undefined,
    }
  }

  if (isOrderCompletedEvent(event.eventName)) {
    await recoverCheckoutsForOrder(supabase, accountId, contact, event)
    await logWebhook(supabase, accountId, event, 'success')
    return {
      ok: true,
      eventName: event.eventName,
      contactId: contact.id,
    }
  }

  if (isBrowseRecoveryEvent(event.eventName)) {
    await startBrowseRecoveryFromShopflo(supabase, accountId, contact, event)
  }

  // Identity events (page views) still save the contact.
  await logWebhook(supabase, accountId, event, 'success')
  return {
    ok: true,
    eventName: event.eventName,
    contactId: contact.id,
  }
}

async function startBrowseRecoveryFromShopflo(
  supabase: SupabaseClient,
  accountId: string,
  contact: {
    id: string
    phone?: string | null
    marketing_opt_in?: boolean | null
    whatsapp_marketing_opt_in?: boolean | null
    marketing_opt_out_at?: string | null
  },
  event: ShopfloMappedEvent,
): Promise<void> {
  if (!hasWhatsAppPhone(contact.phone || event.phone)) return
  if (event.marketingConsent !== true && !contactHasMarketingConsent(contact)) {
    return
  }

  const productName =
    event.productName ||
    (event.eventName === 'product_page_viewed' ? null : event.pageTitle) ||
    'handmade pickles'
  if (!productName) return

  const { data: activeSeq } = await supabase
    .from('shopify_recovery_tracking')
    .select('id, sequence_id, current_step, metadata, status')
    .eq('contact_id', contact.id)
    .eq('status', 'in_progress')
    .limit(1)
    .maybeSingle()

  const productUrl = event.productUrl || event.pageUrl
  const metadata = {
    product_title: productName,
    price: event.productPrice || undefined,
    product_url: productUrl ? toCustomerStoreUrl(productUrl) : undefined,
    image_url: event.productImage || undefined,
    source: 'shopflo',
    shopflo_event: event.eventName,
  }

  if (activeSeq?.id) {
    const { data: sequence } = await supabase
      .from('shopify_automation_sequences')
      .select('id, trigger_type')
      .eq('id', activeSeq.sequence_id)
      .maybeSingle()
    if (
      sequence?.trigger_type === 'browse_abandoned' &&
      activeSeq.current_step === 1 &&
      event.eventName === 'product_page_viewed' &&
      event.productName
    ) {
      await supabase
        .from('shopify_recovery_tracking')
        .update({
          metadata: { ...(activeSeq.metadata || {}), ...metadata },
          updated_at: new Date().toISOString(),
        })
        .eq('id', activeSeq.id)
    }
    return
  }

  const { data: sequence } = await supabase
    .from('shopify_automation_sequences')
    .select('id, is_active')
    .eq('account_id', accountId)
    .eq('trigger_type', 'browse_abandoned')
    .eq('is_active', true)
    .maybeSingle()
  if (!sequence) return

  const { data: step } = await supabase
    .from('shopify_automation_sequence_steps')
    .select('id, delay_minutes_from_previous_step, meta_approval_status, is_active')
    .eq('sequence_id', sequence.id)
    .eq('step_order', 1)
    .eq('is_active', true)
    .eq('meta_approval_status', 'approved')
    .maybeSingle()
  if (!step) return

  const delay = step.delay_minutes_from_previous_step ?? 90
  const nextSendAt = new Date(Date.now() + delay * 60000).toISOString()

  await supabase.from('shopify_recovery_tracking').insert({
    account_id: accountId,
    contact_id: contact.id,
    sequence_id: sequence.id,
    current_step: 1,
    status: 'in_progress',
    next_send_at: nextSendAt,
    metadata,
  })
}

async function upsertAbandonedCheckout(
  supabase: SupabaseClient,
  accountId: string,
  userId: string,
  contact: { id: string; name?: string | null; phone?: string | null },
  event: ShopfloMappedEvent,
): Promise<{ checkoutId: string | null }> {
  const checkoutId = recoveryCheckoutId(event)
  if (!checkoutId) {
    console.warn('[shopflo-webhook] cart recovery event without checkout key')
    return { checkoutId: null }
  }

  const abandonedUrl = event.abandonedCheckoutUrl
    ? toCustomerStoreUrl(event.abandonedCheckoutUrl)
    : event.productUrl
      ? toCustomerStoreUrl(event.productUrl)
      : null
  const lineItems = event.lineItems
  const totalPrice = event.totalPrice
  const currency = event.currency
  const cartToken = event.cartToken
    ? `shopflo:${event.cartToken}`
    : event.tokenId
      ? `shopflo:${event.tokenId}`
      : null

  const dealTitle = `Cart - ${contact.name || 'Shopflo Customer'}`
  const dealId = await createOrUpdateShopifyDeal(
    supabase,
    accountId,
    userId,
    contact.id,
    checkoutId,
    dealTitle,
    totalPrice,
    currency,
  )

  const { data: existing } = await supabase
    .from('shopify_checkouts')
    .select('status')
    .eq('shopify_checkout_id', checkoutId)
    .maybeSingle()

  const alreadyPaid = await paidCartShouldNotNudge(supabase, {
    contactId: contact.id,
    cartToken,
    abandonedUrl,
    lineItems,
    checkoutStartedAt: event.createdAt || isoFromTimestamp(event.timestampMs),
  })

  const status =
    alreadyPaid || existing?.status === 'recovered'
      ? 'recovered'
      : existing?.status || 'open'

  const createdAt =
    event.createdAt || isoFromTimestamp(event.timestampMs) || new Date().toISOString()

  const { error: upsertErr } = await supabase.from('shopify_checkouts').upsert(
    {
      account_id: accountId,
      shopify_checkout_id: checkoutId,
      contact_id: contact.id,
      deal_id: dealId,
      customer_phone: event.phone,
      customer_email: event.email,
      customer_name: contact.name,
      cart_token: cartToken,
      abandoned_checkout_url: abandonedUrl,
      total_price: totalPrice,
      currency,
      line_items: lineItems,
      status,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'shopify_checkout_id' },
  )

  if (upsertErr) throw upsertErr

  if (status === 'recovered' && dealId) {
    await moveDealToStageName(supabase, dealId, 'Cart Recovered', accountId)
  }

  if (status !== 'recovered') {
    await initializeCheckoutRecoverySequence(
      supabase,
      accountId,
      contact.id,
      checkoutId,
      createdAt,
    )
  }

  return { checkoutId }
}

async function recoverCheckoutsForOrder(
  supabase: SupabaseClient,
  accountId: string,
  contact: { id: string },
  event: ShopfloMappedEvent,
): Promise<void> {
  const recoveredDealIds: string[] = []
  const recoveredCheckoutUuids: string[] = []

  const markRecovered = async (
    rows: { id: string; deal_id?: string | null }[],
  ) => {
    for (const checkout of rows) {
      if (!recoveredCheckoutUuids.includes(checkout.id)) {
        recoveredCheckoutUuids.push(checkout.id)
      }
      if (checkout.deal_id && !recoveredDealIds.includes(checkout.deal_id)) {
        recoveredDealIds.push(checkout.deal_id)
      }
      await supabase
        .from('shopify_checkouts')
        .update({ status: 'recovered', updated_at: new Date().toISOString() })
        .eq('id', checkout.id)
    }
  }

  // Exact shopflo checkout / token id
  if (event.shopifyCheckoutId) {
    const { data } = await supabase
      .from('shopify_checkouts')
      .select('id, deal_id')
      .eq('shopify_checkout_id', event.shopifyCheckoutId)
      .neq('status', 'recovered')
    await markRecovered(data || [])
  }

  const cartToken = event.cartToken
    ? `shopflo:${event.cartToken}`
    : event.tokenId
      ? `shopflo:${event.tokenId}`
      : null

  if (recoveredCheckoutUuids.length === 0 && cartToken) {
    const { data } = await supabase
      .from('shopify_checkouts')
      .select('id, deal_id')
      .eq('contact_id', contact.id)
      .eq('cart_token', cartToken)
      .neq('status', 'recovered')
    await markRecovered(data || [])
  }

  // Product match fallback (same as Magic Checkout)
  if (recoveredCheckoutUuids.length === 0 && event.lineItems.length > 0) {
    const { data: openCheckouts } = await supabase
      .from('shopify_checkouts')
      .select('id, deal_id, line_items')
      .eq('contact_id', contact.id)
      .neq('status', 'recovered')
      .gte(
        'created_at',
        new Date(Date.now() - 21 * 24 * 60 * 60 * 1000).toISOString(),
      )
      .order('created_at', { ascending: false })

    const matches = (openCheckouts || []).filter((c) =>
      orderCoversCheckout(event.lineItems, c.line_items),
    )
    await markRecovered(matches)
  }

  for (const dealId of recoveredDealIds) {
    await moveDealToStageName(supabase, dealId, 'Cart Recovered', accountId)
  }

  if (recoveredCheckoutUuids.length > 0) {
    await supabase
      .from('shopify_recovery_tracking')
      .update({ status: 'stopped', updated_at: new Date().toISOString() })
      .in('shopify_checkout_id', recoveredCheckoutUuids)
      .eq('status', 'active')
  }
}

function isoFromTimestamp(ms: number | null): string | null {
  if (ms == null || !Number.isFinite(ms)) return null
  // Shop Pass samples use ms epoch
  const d = new Date(ms > 1e12 ? ms : ms * 1000)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

async function logWebhook(
  supabase: SupabaseClient,
  accountId: string,
  event: ShopfloMappedEvent,
  status: 'success' | 'failed',
  errorMessage?: string,
) {
  try {
    await supabase.from('shopify_webhook_logs').insert({
      account_id: accountId,
      topic: `shopflo/${event.eventName}`,
      payload: event.raw,
      status,
      ...(errorMessage ? { error_message: errorMessage } : {}),
    })
  } catch (err) {
    console.warn(
      '[shopflo-webhook] log failed:',
      err instanceof Error ? err.message : err,
    )
  }
}
