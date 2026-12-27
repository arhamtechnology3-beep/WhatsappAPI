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
  | 'checkout_initiated'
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
  productName: string | null
  productPrice: string | null
  productUrl: string | null
  productImage: string | null
  pageUrl: string | null
  pageTitle: string | null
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
  if (value === 'true') return true
  if (value === 'false') return false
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

function firstNumber(...values: unknown[]): number | null {
  for (const v of values) {
    const n = asNumber(v)
    if (n != null) return n
  }
  return null
}

function normalizeEventName(name: string): string {
  return name.trim().toLowerCase().replace(/[\s-]+/g, '_')
}

function pickEventName(raw: Record<string, unknown>): string {
  return normalizeEventName(
    firstString(raw.event_name, raw.eventName) || 'unknown',
  )
}

function unwrapPayload(raw: Record<string, unknown>): Record<string, unknown> {
  const eventPayload = asRecord(raw.eventPayload)
  if (eventPayload) return { ...raw, ...eventPayload }
  const data = asRecord(raw.data)
  if (data) return { ...raw, ...data }
  return raw
}

function checkoutRecord(body: Record<string, unknown>) {
  return asRecord(body.checkout)
}

function cartRecord(body: Record<string, unknown>) {
  return asRecord(body.cart)
}

function paymentRecord(body: Record<string, unknown>) {
  return asRecord(body.payment)
}

function uiRecord(body: Record<string, unknown>) {
  return asRecord(body.uiData) || asRecord(body.ui_data)
}

function pricingRecord(body: Record<string, unknown>) {
  return asRecord(checkoutRecord(body)?.pricing)
}

/** ShopFlo cart clicks send paise (39900). Checkout line items are already rupees. */
function cartMoneyToRupees(value: unknown): number | null {
  const n = asNumber(value)
  if (n == null) return null
  if (Number.isInteger(n) && Math.abs(n) >= 1000) return n / 100
  return n
}

function extractPhone(body: Record<string, unknown>): string | null {
  const userData = asRecord(body.userData) || asRecord(body.user_data)
  const customer = asRecord(body.customer)
  const checkout = checkoutRecord(body)
  const shipping =
    asRecord(body.shipping_address) || asRecord(checkout?.shipping_address)
  const billing =
    asRecord(body.billing_address) || asRecord(checkout?.billing_address)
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
  const checkout = checkoutRecord(body)
  const shipping =
    asRecord(body.shipping_address) || asRecord(checkout?.shipping_address)
  const billing =
    asRecord(body.billing_address) || asRecord(checkout?.billing_address)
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
  const checkout = checkoutRecord(body)
  const shipping = asRecord(checkout?.shipping_address)
  return {
    firstName: firstString(
      userData?.firstName,
      userData?.first_name,
      customer?.first_name,
      customer?.firstName,
      shipping?.first_name,
      body.firstName,
      body.first_name,
    ),
    lastName: firstString(
      userData?.lastName,
      userData?.last_name,
      customer?.last_name,
      customer?.lastName,
      shipping?.last_name,
      body.lastName,
      body.last_name,
    ),
  }
}

function extractMarketingConsent(body: Record<string, unknown>): boolean | null {
  const customer = asRecord(body.customer)
  const userData = asRecord(body.userData) || asRecord(body.user_data)
  return (
    asBool(customer?.marketing_consent) ??
    asBool(customer?.marketingConsent) ??
    asBool(userData?.marketingConsent) ??
    asBool(userData?.marketing_consent) ??
    asBool(body.marketing_consent) ??
    asBool(body.marketingConsent)
  )
}

function mapLineItem(
  item: unknown,
  opts?: { cartPaise?: boolean },
): ShopfloMappedLineItem | null {
  const row = asRecord(item)
  if (!row) return null
  const title = firstString(row.title, row.product_name, row.name)
  const quantity = asNumber(row.quantity) ?? 1
  const rawPrice = row.price ?? row.product_price
  const price = opts?.cartPaise
    ? (cartMoneyToRupees(rawPrice) ?? rawPrice)
    : rawPrice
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

function mapLineItemList(
  raw: unknown,
  opts?: { cartPaise?: boolean },
): ShopfloMappedLineItem[] {
  if (!Array.isArray(raw)) return []
  return raw
    .map((item) => mapLineItem(item, opts))
    .filter((x): x is ShopfloMappedLineItem => !!x)
}

function extractLineItems(body: Record<string, unknown>): ShopfloMappedLineItem[] {
  const checkout = checkoutRecord(body)
  const cart = cartRecord(body)
  const fromBody = mapLineItemList(body.line_items ?? body.lineItems)
  if (fromBody.length) return fromBody
  const fromCheckout = mapLineItemList(checkout?.line_items ?? checkout?.lineItems)
  if (fromCheckout.length) return fromCheckout
  return mapLineItemList(cart?.line_items ?? cart?.lineItems, { cartPaise: true })
}

function noteAttrValue(
  body: Record<string, unknown>,
  name: string,
): string | null {
  const checkout = checkoutRecord(body)
  const attrs = body.note_attributes ?? checkout?.note_attributes
  if (!Array.isArray(attrs)) return null
  for (const a of attrs) {
    const row = asRecord(a)
    if (!row) continue
    if (asString(row.name) === name) return asString(row.value)
  }
  return null
}

function extractAbandonedUrl(body: Record<string, unknown>): string | null {
  const checkout = checkoutRecord(body)
  const tokenId = firstString(
    body.token_id,
    body.tokenId,
    checkout?.token_id,
    checkout?.tokenId,
  )
  const fromToken =
    tokenId && /^https?:\/\//i.test(tokenId) ? tokenId : null
  return firstString(
    body.abandoned_checkout_url,
    body.abandonedCheckoutUrl,
    checkout?.abandoned_checkout_url,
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
  const checkout = checkoutRecord(body)
  const ui = uiRecord(body)
  const checkoutId = firstString(
    body.checkout_id,
    body.checkoutId,
    checkout?.checkout_id,
    checkout?.checkoutId,
  )
  let tokenId = firstString(
    body.token_id,
    body.tokenId,
    checkout?.token_id,
    checkout?.tokenId,
  )
  // token_id sometimes is a full URL — keep raw for URL, strip for id key
  if (tokenId && /^https?:\/\//i.test(tokenId)) {
    try {
      const u = new URL(tokenId)
      tokenId = u.searchParams.get('tokenId') || tokenId
    } catch {
      /* keep */
    }
  }
  const cartToken = firstString(
    body.cart_token,
    body.cartToken,
    checkout?.cart_token,
    checkout?.cartToken,
  )
  // tokenId is present on click, initiate, and abandon, so those events
  // update one checkout row. checkoutId alone would split the click event.
  const rawKey = tokenId || checkoutId || cartToken
  const shopifyCheckoutId = rawKey ? `shopflo:${rawKey}` : null
  return { checkoutId, tokenId, cartToken, shopifyCheckoutId }
}

function extractShopDomainHint(body: Record<string, unknown>): string | null {
  const clientData = asRecord(body.clientData)
  const uiData = uiRecord(body)
  const candidates = [
    firstString(clientData?.brandUrl, body.brandUrl),
    firstString(uiData?.pageUrl, body.page_url, body.pageUrl),
    firstString(body.product_url, uiData?.productUrl, body.collection_page_url),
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
  const checkout = checkoutRecord(body)
  return firstString(body.created_at, body.createdAt, checkout?.created_at)
}

function extractTimestampMs(body: Record<string, unknown>): number | null {
  return asNumber(body.timestamp)
}

function extractTotalPrice(body: Record<string, unknown>): number {
  const payment = paymentRecord(body)
  const pricing = pricingRecord(body)
  const cart = cartRecord(body)
  const checkoutTotal = firstNumber(
    body.total_price,
    body.total_payable,
    body.totalPrice,
    payment?.total_price,
    payment?.total_payable,
    payment?.amount,
    pricing?.total_payable,
    pricing?.total,
  )
  if (checkoutTotal != null) return checkoutTotal
  const cartTotal = cartMoneyToRupees(cart?.total_price ?? cart?.totalPrice)
  return cartTotal ?? 0
}

function extractCurrency(body: Record<string, unknown>): string {
  const cart = cartRecord(body)
  const payment = paymentRecord(body)
  return firstString(body.currency, cart?.currency, payment?.currency) || 'INR'
}

/**
 * Map a raw Shopflo / Shop Pass webhook JSON body into a flat CRM shape.
 */
export function mapShopfloEvent(rawInput: unknown): ShopfloMappedEvent | null {
  const raw = asRecord(rawInput)
  if (!raw) return null

  const body = unwrapPayload(raw)
  const ui = uiRecord(body)
  const eventName = pickEventName(raw)
  const phone = extractPhone(body)
  const email = extractEmail(body)
  const { firstName, lastName } = extractNames(body)
  const keys = extractCheckoutKey(body)
  const lineItems = extractLineItems(body)
  const productName = firstString(
    ui?.productName,
    body.product_name,
    body.productName,
    lineItems[0]?.title,
  )
  const productPrice = firstString(
    ui?.productPrice,
    body.product_price,
    body.productPrice,
    lineItems[0]?.price,
  )
  const productUrl = firstString(
    ui?.productUrl,
    body.product_url,
    body.productUrl,
    ui?.pageUrl,
    body.page_url,
  )
  const productImage = firstString(
    ui?.productImage,
    body.product_image,
    lineItems[0]?.product_image,
    lineItems[0]?.image,
  )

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
    currency: extractCurrency(body),
    totalPrice: extractTotalPrice(body),
    lineItems,
    productName,
    productPrice,
    productUrl,
    productImage,
    pageUrl: firstString(ui?.pageUrl, body.page_url, body.pageUrl),
    pageTitle: firstString(ui?.pageTitle, body.page_title, body.pageTitle),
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

export function isCartRecoveryEvent(name: string): boolean {
  return (
    name === 'checkout_abandoned' ||
    name === 'checkout_initiated' ||
    name === 'checkout_clicked' ||
    name === 'added_to_cart_ui' ||
    name === 'added_to_cart'
  )
}

export function isBrowseRecoveryEvent(name: string): boolean {
  return (
    name === 'product_page_viewed' ||
    name === 'collection_page_viewed' ||
    name === 'store_page_view'
  )
}

export function isOrderCompletedEvent(name: string): boolean {
  return name === 'order_completed'
}
