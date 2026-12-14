/**
 * Normalize Shop Pass / Shopflo webhook payloads (snake_case + camelCase).
 * See Shop Pass Webhook Events PDF — not a Shopify schema.
 */

export type ShopfloEventName =
  | 'store_page_view'
  | 'collection_page_viewed'
  | 'product_page_viewed'
  | 'added_to_cart_ui'
  | 'checkout_clicked'
  | 'checkout_abandoned'
  | 'order_completed'
  | string

export type ShopfloMappedLineItem = {
  id?: string
  product_id?: string
  variant_id?: string
  title?: string
  quantity?: number
  price?: string | number
  sku?: string
  image?: string
  product_image?: string
  variant_name?: string
}

export type ShopfloMappedEvent = {
  eventName: ShopfloEventName
  phone: string | null
  email: string | null
  firstName: string | null
  lastName: string | null
  marketingConsent: boolean | null
  sessionId: string | null
  checkoutId: string | null
  /** Prefixed id safe to store as shopify_checkout_id */
  shopifyCheckoutId: string | null
  tokenId: string | null
  cartToken: string | null
  abandonedCheckoutUrl: string | null
  orderId: string | null
  orderName: string | null
  currency: string
  totalPrice: number
  lineItems: ShopfloMappedLineItem[]
  createdAt: string | null
  timestampMs: number | null
  shopDomainHint: string | null
  source: string | null
  raw: Record<string, unknown>
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function asString(value: unknown): string | null {
  if (value == null) return null
  if (typeof value === 'string') {
    const t = value.trim()
    return t.length ? t : null
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return null
}

function asBool(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value
  return null
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const n = parseFloat(value)
    return Number.isFinite(n) ? n : null
  }
  return null
}

function firstString(...values: unknown[]): string | null {
  for (const v of values) {
    const s = asString(v)
    if (s) return s
  }
  return null
}

function pickEventName(raw: Record<string, unknown>): string {
  return (
    firstString(raw.event_name, raw.eventName) ||
    'unknown'
  ).toLowerCase()
}

function unwrapPayload(raw: Record<string, unknown>): Record<string, unknown> {
  const eventPayload = asRecord(raw.eventPayload)
  if (eventPayload) return { ...raw, ...eventPayload }
  const data = asRecord(raw.data)
  if (data) return { ...raw, ...data }
  return raw
}

function extractPhone(body: Record<string, unknown>): string | null {
  const userData = asRecord(body.userData) || asRecord(body.user_data)
  const customer = asRecord(body.customer)
  const shipping = asRecord(body.shipping_address)
  const billing = asRecord(body.billing_address)
  return firstString(
    body.phone,
    userData?.phone,
    customer?.phone,
    shipping?.phone,
    billing?.phone,
  )
}

function extractEmail(body: Record<string, unknown>): string | null {
  const userData = asRecord(body.userData) || asRecord(body.user_data)
  const customer = asRecord(body.customer)
  const shipping = asRecord(body.shipping_address)
  const billing = asRecord(body.billing_address)
  return firstString(
    body.email,
    userData?.email,
    customer?.email,
    shipping?.email,
    billing?.email,
  )
}

function extractNames(body: Record<string, unknown>): {
  firstName: string | null
  lastName: string | null
} {
  const userData = asRecord(body.userData) || asRecord(body.user_data)
  const customer = asRecord(body.customer)
  return {
    firstName: firstString(
      userData?.firstName,
      userData?.first_name,
      customer?.first_name,
      customer?.firstName,
      body.firstName,
      body.first_name,
    ),
    lastName: firstString(
      userData?.lastName,
      userData?.last_name,
      customer?.last_name,
      customer?.lastName,
      body.lastName,
      body.last_name,
    ),
  }
}

function extractMarketingConsent(body: Record<string, unknown>): boolean | null {
  const customer = asRecord(body.customer)
  return asBool(customer?.marketing_consent) ?? asBool(body.marketing_consent)
}

function mapLineItem(item: unknown): ShopfloMappedLineItem | null {
  const row = asRecord(item)
  if (!row) return null
  const title = firstString(row.title, row.product_name, row.name)
  const quantity = asNumber(row.quantity) ?? 1
  const price = row.price ?? row.product_price
  const id = firstString(row.id, row.item_id, row.variant_id)
  const productId = firstString(row.product_id)
  const variantId = firstString(row.variant_id, row.item_id, row.id)
  return {
    id: id || undefined,
    product_id: productId || undefined,
    variant_id: variantId || undefined,
    title: title || undefined,
    quantity,
    price: price as string | number | undefined,
    sku: firstString(row.sku) || undefined,
    image: firstString(row.image, row.product_image) || undefined,
    product_image: firstString(row.product_image, row.image) || undefined,
    variant_name: firstString(row.variant_name) || undefined,
  }
}

function extractLineItems(body: Record<string, unknown>): ShopfloMappedLineItem[] {
  const raw = body.line_items
  if (!Array.isArray(raw)) return []
  return raw.map(mapLineItem).filter((x): x is ShopfloMappedLineItem => !!x)
}

function noteAttrValue(
  body: Record<string, unknown>,
  name: string,
): string | null {
  const attrs = body.note_attributes
  if (!Array.isArray(attrs)) return null
  for (const a of attrs) {
    const row = asRecord(a)
    if (!row) continue
    if (asString(row.name) === name) return asString(row.value)
  }
  return null
}

function extractAbandonedUrl(body: Record<string, unknown>): string | null {
  const tokenId = firstString(body.token_id, body.tokenId)
  const fromToken =
    tokenId && /^https?:\/\//i.test(tokenId) ? tokenId : null
  return firstString(
    body.abandoned_checkout_url,
    body.abandonedCheckoutUrl,
    noteAttrValue(body, 'shopflo_checkout_url'),
    asRecord(body.utm_params)?.shopflo_checkout_url,
    fromToken,
  )
}

function extractCheckoutKey(body: Record<string, unknown>): {
  checkoutId: string | null
  tokenId: string | null
  cartToken: string | null
  shopifyCheckoutId: string | null
} {
  const checkoutId = firstString(body.checkout_id, body.checkoutId)
  let tokenId = firstString(body.token_id, body.tokenId)
  // token_id sometimes is a full URL — keep raw for URL, strip for id key
  if (tokenId && /^https?:\/\//i.test(tokenId)) {
    try {
      const u = new URL(tokenId)
      tokenId = u.searchParams.get('tokenId') || tokenId
    } catch {
      /* keep */
    }
  }
  const cartToken = firstString(body.cart_token, body.cartToken)
  const rawKey = checkoutId || tokenId || cartToken
  const shopifyCheckoutId = rawKey ? `shopflo:${rawKey}` : null
  return { checkoutId, tokenId, cartToken, shopifyCheckoutId }
}

function extractShopDomainHint(body: Record<string, unknown>): string | null {
  const clientData = asRecord(body.clientData)
  const uiData = asRecord(body.uiData)
  const candidates = [
    firstString(clientData?.brandUrl, body.brandUrl),
    firstString(uiData?.pageUrl, body.page_url, body.pageUrl),
    firstString(body.product_url, body.collection_page_url),
  ]
  for (const url of candidates) {
    if (!url) continue
    try {
      const host = new URL(url.startsWith('http') ? url : `https://${url}`).hostname
        .toLowerCase()
        .replace(/^www\./, '')
      if (host.endsWith('.myshopify.com') || host.includes('divyaprabha')) {
        return host
      }
    } catch {
      /* ignore */
    }
  }
  return null
}

function extractCreatedAt(body: Record<string, unknown>): string | null {
  return firstString(body.created_at, body.createdAt)
}

function extractTimestampMs(body: Record<string, unknown>): number | null {
  return asNumber(body.timestamp)
}

/**
 * Map a raw Shopflo / Shop Pass webhook JSON body into a flat CRM shape.
 */
export function mapShopfloEvent(rawInput: unknown): ShopfloMappedEvent | null {
  const raw = asRecord(rawInput)
  if (!raw) return null

  const body = unwrapPayload(raw)
  const eventName = pickEventName(raw)
  const phone = extractPhone(body)
  const email = extractEmail(body)
  const { firstName, lastName } = extractNames(body)
  const keys = extractCheckoutKey(body)
  const lineItems = extractLineItems(body)
  const totalPrice =
    asNumber(body.total_price) ??
    asNumber(body.total_payable) ??
    asNumber(body.totalPrice) ??
    0

  return {
    eventName,
    phone,
    email,
    firstName,
    lastName,
    marketingConsent: extractMarketingConsent(body),
    sessionId: firstString(body.session_id, body.sessionId, raw.sessionId),
    checkoutId: keys.checkoutId,
    shopifyCheckoutId: keys.shopifyCheckoutId,
    tokenId: keys.tokenId,
    cartToken: keys.cartToken,
    abandonedCheckoutUrl: extractAbandonedUrl(body),
    orderId: firstString(body.order_id, body.orderId),
    orderName: firstString(body.order_name, body.orderName),
    currency: firstString(body.currency) || 'INR',
    totalPrice,
    lineItems,
    createdAt: extractCreatedAt(body),
    timestampMs: extractTimestampMs(body),
    shopDomainHint: extractShopDomainHint(body),
    source: firstString(body.source),
    raw,
  }
}

export function isCartAbandonEvent(name: string): boolean {
  return name === 'checkout_abandoned'
}

export function isOrderCompletedEvent(name: string): boolean {
  return name === 'order_completed'
}
