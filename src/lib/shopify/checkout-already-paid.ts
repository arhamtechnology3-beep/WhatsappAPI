import type { SupabaseClient } from '@supabase/supabase-js'
import {
  orderPaidThisCheckout,
  siblingAlreadyRecovered,
  type CheckoutIdentity,
} from '@/lib/shopify/recovery-conversion'

/**
 * True when this checkout is the same cart the customer already paid,
 * or a second Shopify id for a checkout we already marked recovered.
 * A new cart of a pickle they bought weeks ago stays eligible.
 */
export async function paidCartShouldNotNudge(
  supabase: SupabaseClient,
  opts: {
    contactId: string
    selfId?: string | null
    cartToken?: string | null
    abandonedUrl?: string | null
    lineItems: unknown
    checkoutStartedAt?: string | null
  },
): Promise<boolean> {
  const self: CheckoutIdentity = {
    id: opts.selfId,
    cart_token: opts.cartToken,
    abandoned_checkout_url: opts.abandonedUrl,
  }
  const token = (opts.cartToken || '').trim()
  const url = (opts.abandonedUrl || '').trim()
  if (token || url) {
    let query = supabase
      .from('shopify_checkouts')
      .select('id, status, cart_token, abandoned_checkout_url')
      .eq('contact_id', opts.contactId)
      .eq('status', 'recovered')
      .limit(10)
    if (token) query = query.eq('cart_token', token)
    const { data: recovered } = await query
    if (siblingAlreadyRecovered(self, (recovered || []) as CheckoutIdentity[])) {
      return true
    }
  }

  if (!opts.checkoutStartedAt || !Number.isFinite(Date.parse(opts.checkoutStartedAt))) {
    return false
  }
  const since = new Date(Date.parse(opts.checkoutStartedAt) - 60 * 60 * 1000).toISOString()
  const { data: orders } = await supabase
    .from('shopify_orders')
    .select('line_items, created_at')
    .eq('contact_id', opts.contactId)
    .gte('created_at', since)
    .limit(20)
  return orderPaidThisCheckout(orders || [], opts.lineItems, opts.checkoutStartedAt)
}
