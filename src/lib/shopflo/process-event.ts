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
  isCartAbandonEvent,
  isOrderCompletedEvent,
  mapShopfloEvent,
  type ShopfloMappedEvent,
} from './map-event'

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

/**
 * Ingest one Shopflo webhook payload.
 * Rule: phone required → upsert contact; abandon/order also drive cart recovery.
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

  // Only set marketing when Shop Pass explicitly consents — do not invent opt-in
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

  if (isCartAbandonEvent(event.eventName)) {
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

  // Identity-only (page views / add-to-cart / checkout_clicked with phone)
  await logWebhook(supabase, accountId, event, 'success')
  return {
    ok: true,
    eventName: event.eventName,
    contactId: contact.id,
  }
}

async function upsertAbandonedCheckout(
  supabase: SupabaseClient,
  accountId: string,
  userId: string,
  contact: { id: string; name?: string | null; phone?: string | null },
  event: ShopfloMappedEvent,
): Promise<{ checkoutId: string | null }> {
  const checkoutId = event.shopifyCheckoutId
  if (!checkoutId) {
    console.warn('[shopflo-webhook] checkout_abandoned without checkout key')
    return { checkoutId: null }
  }

  const abandonedUrl = event.abandonedCheckoutUrl
    ? toCustomerStoreUrl(event.abandonedCheckoutUrl)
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
