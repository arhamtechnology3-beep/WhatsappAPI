/**
 * When to stop a recovery drip.
 *
 * Cart drips are keyed to the linked checkout only. A later order from
 * the same phone must not cancel a *different* open cart (one with none
 * of the ordered products).
 * Browse drips stop if that contact adds to cart or orders after the
 * browse session started.
 */

export function shouldStopCartDrip(checkoutStatus: string | null | undefined): boolean {
  return checkoutStatus === 'recovered'
}

export type CheckoutIdentity = {
  id?: string | null
  cart_token?: string | null
  abandoned_checkout_url?: string | null
  status?: string | null
}

function checkoutUrlKey(url?: string | null): string {
  const raw = (url || '').trim()
  if (!raw) return ''
  try {
    const parsed = new URL(raw)
    return `${parsed.origin}${parsed.pathname}`
  } catch {
    return raw.split('?')[0]
  }
}

/**
 * Shopify keeps one abandoned checkout under two ids (checkout token and
 * numeric id). A paid cart is already recovered on one row; the other must
 * not start a new drip.
 */
export function siblingAlreadyRecovered(
  self: CheckoutIdentity,
  siblings: CheckoutIdentity[],
): boolean {
  const token = (self.cart_token || '').trim()
  const url = checkoutUrlKey(self.abandoned_checkout_url)
  if (!token && !url) return false
  return siblings.some((sibling) => {
    if (sibling.status !== 'recovered') return false
    if (self.id && sibling.id === self.id) return false
    const sameToken = !!token && (sibling.cart_token || '').trim() === token
    const sameUrl = !!url && checkoutUrlKey(sibling.abandoned_checkout_url) === url
    return sameToken || sameUrl
  })
}

/**
 * The customer paid this cart: an order contains its products and was
 * placed at or after the checkout started (1h slack). An older order of
 * the same pickle does not cancel a new cart.
 */
export function orderPaidThisCheckout(
  orders: { line_items?: unknown; created_at?: string | null }[],
  checkoutItems: unknown,
  checkoutStartedAt: string | null | undefined,
): boolean {
  const started = checkoutStartedAt ? Date.parse(checkoutStartedAt) : NaN
  if (!Number.isFinite(started)) return false
  const slackMs = 60 * 60 * 1000
  return orders.some((order) => {
    const at = order.created_at ? Date.parse(order.created_at) : NaN
    if (!Number.isFinite(at) || at < started - slackMs) return false
    return orderCoversCheckout(order.line_items, checkoutItems)
  })
}

type LineItemLike = { variant_id?: unknown; product_id?: unknown }

/**
 * Orders from Razorpay MagicCheckout carry no cart_token, so the open
 * checkout is matched by product instead: the order recovers it when it
 * contains any variant (or product, when variants are missing) from it.
 */
export function orderCoversCheckout(orderItems: unknown, checkoutItems: unknown): boolean {
  const list = (v: unknown): LineItemLike[] => (Array.isArray(v) ? v : [])
  const ids = (items: LineItemLike[], key: keyof LineItemLike) =>
    new Set(items.map((li) => li[key]).filter((id) => id != null && id !== '').map(String))
  const order = list(orderItems)
  const checkout = list(checkoutItems)
  if (order.length === 0 || checkout.length === 0) return false
  const orderVariants = ids(order, 'variant_id')
  const checkoutVariants = ids(checkout, 'variant_id')
  if (orderVariants.size && checkoutVariants.size) {
    return [...checkoutVariants].some((id) => orderVariants.has(id))
  }
  const orderProducts = ids(order, 'product_id')
  return [...ids(checkout, 'product_id')].some((id) => orderProducts.has(id))
}

export function shouldStopBrowseDrip(opts: {
  addedToCartAfterStart: boolean
  orderedAfterStart: boolean
}): boolean {
  return opts.addedToCartAfterStart || opts.orderedAfterStart
}

/** Inbox inquiry drip stops on any Shopify order for that contact. */
export function shouldStopInquiryDrip(orderedAfterStart: boolean): boolean {
  return orderedAfterStart
}
