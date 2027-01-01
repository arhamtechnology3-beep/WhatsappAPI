import type { TemplateButton, TemplateSampleValues } from '@/types'
import { extractVariableIndices } from '@/lib/whatsapp/template-validators'

/** Meta language for wacrm Shopify templates. Must match the approved Graph locale. */
export const WACRM_TEMPLATE_LANGUAGE = 'en_US'

/**
 * Older names already exist on the live WABA (en_US). Meta rejects recreate.
 * Cart abandoned v1–v3 were all used before; the live recipe is v4.
 * Install recipes remaps automations to these canonical names.
 */
export const RECIPE_NAME_RENAMES: Readonly<Record<string, string>> = {
  wacrm_cart_abandoned_v1: 'wacrm_cart_abandoned_v4',
  wacrm_cart_abandoned_v2: 'wacrm_cart_abandoned_v4',
  wacrm_cart_abandoned_v3: 'wacrm_cart_abandoned_v4',
  wacrm_cart_reminder_step2_v1: 'wacrm_cart_reminder_step2_v2',
  wacrm_cart_reminder_step3_v1: 'wacrm_cart_reminder_step3_v2',
  wacrm_browse_abandoned_v1: 'wacrm_browse_abandoned_v2',
  wacrm_order_confirmed_v1: 'wacrm_order_confirmed_v2',
  wacrm_order_shipped_v1: 'wacrm_order_shipped_v2',
  wacrm_order_delivered_v1: 'wacrm_order_delivered_v2',
  wacrm_cod_confirmation_v1: 'wacrm_cod_confirmation_v2',
  wacrm_festival_broadcast_v1: 'wacrm_festival_broadcast_v2',
}

export function canonicalRecipeName(name: string): string {
  return RECIPE_NAME_RENAMES[name] ?? name
}

/**
 * Richer versions of live templates. A send switches to the upgrade only
 * once Meta has APPROVED it on the account, so nothing breaks while the
 * new template is pending review.
 */
export const TEMPLATE_UPGRADES: Readonly<Record<string, string>> = {
  wacrm_order_confirmed_v2: 'wacrm_order_confirmed_v3',
  wacrm_order_shipped_v2: 'wacrm_order_shipped_v3',
}

/**
 * Cart drip step 3 without a coupon code (offer is auto-applied at
 * checkout). The drip switches to it from step3 v1/v2 once APPROVED.
 */
export const CART_STEP3_NO_CODE_TEMPLATE = 'wacrm_cart_reminder_step3_v3'

/** Last nudge for contacts who still have not purchased. */
export const NO_PURCHASE_OFFER_TEMPLATE = 'wacrm_no_purchase_offer_v1'
/** Combo closer, sent the day after the offer nudge if they still have not purchased. */
export const NO_PURCHASE_COMBO_TEMPLATE = 'wacrm_no_purchase_combo_v1'

export function isNoPurchaseCloserTemplate(name: string | null | undefined): boolean {
  return name === NO_PURCHASE_OFFER_TEMPLATE || name === NO_PURCHASE_COMBO_TEMPLATE
}

export function isCodedCartStep3Template(name: string | null | undefined): boolean {
  return /^wacrm_cart_reminder_step3_v[12]$/.test(name || '')
}

export type ShopifyRecipeTrigger =
  | 'cart_abandoned'
  | 'cart_abandoned_step2'
  | 'cart_abandoned_step3'
  | 'browse_abandoned'
  | 'visit_nudge'
  | 'shopify_customer_created'
  | 'order_created'
  | 'order_fulfilled'
  | 'order_delivered'
  | 'shipment_in_transit'
  | 'shipment_ofd'
  | 'shipment_ndr'
  | 'shipment_delayed'
  | 'order_review_request'
  | 'order_review_reminder'
  | 'order_refill'
  | 'order_refill_followup'
  | 'broadcast'
  | 'no_purchase_offer'
  | 'no_purchase_combo'

export type RecipeUrlSource =
  | 'checkout_url'
  | 'product_url'
  | 'tracking_url'
  | 'storefront'
  | 'bestsellers'
  /** `order_followups.token` for the /review and /reorder links. */
  | 'followup_token'
  | null

export interface ShopifyTemplateRecipe {
  trigger_type: ShopifyRecipeTrigger
  template_name: string
  category: 'MARKETING' | 'UTILITY'
  language: string
  body: string
  variables: readonly string[]
  default_delay_minutes: number
  header_type: 'image'
  /** Public image used when this recipe is submitted to Meta. */
  header_media_url?: string
  footer_text?: string
  buttons: TemplateButton[]
  /** Parallel to `buttons`: which send-time URL fills a dynamic URL button. */
  button_url_sources: readonly RecipeUrlSource[]
  sample_values: TemplateSampleValues
}

/** Customer-facing store. Never use the *.myshopify.com admin hostname. */
export const STOREFRONT_ORIGIN = 'https://divyaprabhafoods.com'
export const COLLECTION_ALL_PRODUCTS_PATH = 'collections/all-products'

export function storefrontBaseUrl(): string {
  const raw = (process.env.NEXT_PUBLIC_STOREFRONT_URL || STOREFRONT_ORIGIN).trim()
  const withProto = raw.startsWith('http') ? raw : `https://${raw}`
  if (/myshopify\.com/i.test(withProto)) return STOREFRONT_ORIGIN
  return withProto.replace(/\/$/, '')
}

export function shopFromWhatsAppUrl(): string {
  return `${storefrontBaseUrl()}/`
}

export function collectionAllProductsUrl(): string {
  return `${storefrontBaseUrl()}/${COLLECTION_ALL_PRODUCTS_PATH}`
}

export function bestsellersUrl(): string {
  return collectionAllProductsUrl()
}

export function dynamicStorefrontUrl(): string {
  return `${storefrontBaseUrl()}/{{1}}`
}

/**
 * Public origin of this app, baked into the review / reorder buttons when
 * the template is submitted. Not read from env: `.env.local` points at a
 * placeholder and Meta keeps whatever URL was approved.
 */
export const WHATSAPP_LINK_ORIGIN = 'https://whatsapp.arhamtechnology.com'

export const REVIEW_REQUEST_TEMPLATE = 'wacrm_review_request_v1'
export const REVIEW_REMINDER_TEMPLATE = 'wacrm_review_reminder_v1'
export const REFILL_REMINDER_TEMPLATE = 'wacrm_refill_reminder_v1'
export const REFILL_FOLLOWUP_TEMPLATE = 'wacrm_refill_followup_v1'

/** Marketing fallback — Saurashtra map + her photo (served from CRM /public). */
export const DEFAULT_HEADER_IMAGE_URL =
  'https://whatsapp.arhamtechnology.com/whatsapp-headers/marketing-hero.jpg'

export function defaultHeaderImageUrl(): string {
  return process.env.WHATSAPP_DEFAULT_HEADER_IMAGE_URL || DEFAULT_HEADER_IMAGE_URL
}

/** Path+query for a Meta URL button registered as `https://store/{{1}}`. */
export function urlButtonParamFromAbsolute(
  fullUrl: string | null | undefined,
): string {
  if (!fullUrl?.trim()) return ''
  try {
    const u = new URL(fullUrl)
    return `${u.pathname.replace(/^\//, '')}${u.search}`
  } catch {
    return fullUrl.replace(/^https?:\/\/[^/]+\//, '')
  }
}

/**
 * Meta URL-button send params are the suffix that replaces `{{1}}`, never a
 * full `https://…` URL. Pasting a checkout link (or a coupon code) as the
 * variable makes Graph return `#100 Invalid parameter` and the inbox shows
 * a failed bubble with no buttons.
 */
/**
 * Keep only the `wcid` query param when coercing Meta URL-button
 * suffixes — other query junk (coupons pasted as full URLs) is still
 * stripped so Graph does not reject the send.
 */
export function preserveWcidQuery(pathWithMaybeQuery: string): string {
  const [path, query = ''] = pathWithMaybeQuery.split('?')
  if (!query) return path
  const params = new URLSearchParams(query)
  const wcid = params.get('wcid')
  if (!wcid) return path
  return `${path}?wcid=${encodeURIComponent(wcid)}`
}

export function coerceUrlButtonParam(
  templateButtonUrl: string,
  raw?: string | null,
): string | undefined {
  if (extractVariableIndices(templateButtonUrl).length === 0) return undefined
  const trimmed = (raw ?? '').trim()
  if (!trimmed) return undefined
  if (/^https?:\/\//i.test(trimmed)) {
    return (
      preserveWcidQuery(urlButtonParamFromAbsolute(trimmed)) || undefined
    )
  }
  return preserveWcidQuery(trimmed.replace(/^\//, '')) || undefined
}

export function coerceTemplateButtonParams(
  buttons: TemplateButton[] | undefined,
  raw?: Record<number, string> | null,
): Record<number, string> | undefined {
  if (!buttons?.length) return undefined
  const out: Record<number, string> = {}
  buttons.forEach((btn, index) => {
    if (btn.type !== 'URL') return
    const coerced = coerceUrlButtonParam(btn.url, raw?.[index])
    if (coerced) out[index] = coerced
  })
  return Object.keys(out).length ? out : undefined
}

export function resolveTemplateHeaderKind(template: {
  name?: string | null
  header_type?: string | null
  header_handle?: string | null
  header_media_url?: string | null
}): 'text' | 'image' | 'video' | 'document' | undefined {
  const raw = template.header_type?.toLowerCase()
  if (raw === 'text' || raw === 'image' || raw === 'video' || raw === 'document') {
    return raw
  }
  const recipe = template.name ? recipeByName(template.name) : undefined
  if (recipe?.header_type) return recipe.header_type
  if (template.header_handle || template.header_media_url) return 'image'
  return undefined
}

export function templateHasMediaHeader(template: {
  name?: string | null
  header_type?: string | null
  header_handle?: string | null
  header_media_url?: string | null
}): boolean {
  const kind = resolveTemplateHeaderKind(template)
  return kind === 'image' || kind === 'video' || kind === 'document'
}

export function resolveHeaderMediaUrl(
  template: {
    name?: string | null
    header_type?: string | null
    header_handle?: string | null
    header_media_url?: string | null
  },
  override?: string | null,
): string | undefined {
  if (!templateHasMediaHeader(template)) {
    return override?.trim() || undefined
  }
  return (
    override?.trim() ||
    template.header_media_url?.trim() ||
    defaultHeaderImageUrl()
  )
}

export interface TemplateCustomerView {
  header_type?: 'text' | 'image' | 'video' | 'document'
  header_media_url?: string
  header_text?: string
  footer_text?: string
  buttons?: TemplateButton[]
}

/** Snapshot stored on `messages.template_payload` so the inbox can render CTAs. */
export function buildTemplateCustomerView(
  template: {
    header_type?: 'text' | 'image' | 'video' | 'document' | null
    header_content?: string | null
    header_media_url?: string | null
    footer_text?: string | null
    buttons?: TemplateButton[] | null
  },
  params?: {
    headerText?: string
    headerMediaUrl?: string
    buttonParams?: Record<number, string>
  },
): TemplateCustomerView {
  const buttons = (template.buttons ?? []).map((btn, index) => {
    if (btn.type !== 'URL') return btn
    const suffix = coerceUrlButtonParam(btn.url, params?.buttonParams?.[index])
    if (!suffix) return btn
    return { ...btn, url: btn.url.replace(/\{\{1\}\}/g, suffix) }
  })
  const view: TemplateCustomerView = {
    header_type: template.header_type ?? undefined,
    footer_text: template.footer_text ?? undefined,
    buttons: buttons.length ? buttons : undefined,
  }
  if (template.header_type === 'text') {
    view.header_text =
      params?.headerText?.trim() || template.header_content || undefined
  } else {
    view.header_media_url = resolveHeaderMediaUrl(
      template,
      params?.headerMediaUrl,
    )
  }
  return view
}

export function appendWcidToSuffix(suffix: string, wcid?: string | null): string {
  if (!wcid?.trim() || !suffix) return suffix
  if (/[?&]wcid=/.test(suffix)) return suffix
  const sep = suffix.includes('?') ? '&' : '?'
  return `${suffix}${sep}wcid=${encodeURIComponent(wcid.trim())}`
}

export function buildRecipeButtonParams(
  recipe: ShopifyTemplateRecipe,
  urls: {
    checkout_url?: string
    product_url?: string
    tracking_url?: string
    followup_token?: string
    /** Tagged WhatsApp link token — appended to storefront CTA suffixes. */
    wcid?: string
  },
): Record<number, string> {
  const out: Record<number, string> = {}
  recipe.buttons.forEach((button, index) => {
    if (button.type !== 'URL') return
    const source = recipe.button_url_sources[index]
    if (source === 'followup_token') {
      if (urls.followup_token) out[index] = urls.followup_token
    } else if (source === 'checkout_url') {
      out[index] = appendWcidToSuffix(
        urlButtonParamFromAbsolute(urls.checkout_url) || 'checkouts',
        urls.wcid,
      )
    } else if (source === 'product_url') {
      out[index] = appendWcidToSuffix(
        urlButtonParamFromAbsolute(urls.product_url) || COLLECTION_ALL_PRODUCTS_PATH,
        urls.wcid,
      )
    } else if (source === 'bestsellers' || source === 'storefront') {
      out[index] = appendWcidToSuffix(COLLECTION_ALL_PRODUCTS_PATH, urls.wcid)
    } else if (source === 'tracking_url') {
      const tracking = urls.tracking_url || urls.checkout_url
      out[index] =
        urlButtonParamFromAbsolute(tracking) || 'account/orders'
    }
  })
  return out
}

const completePurchase = (): TemplateButton => ({
  type: 'URL',
  text: 'Complete Purchase',
  url: dynamicStorefrontUrl(),
  example: 'checkouts/cn/abc123',
})

const orderNow = (): TemplateButton => ({
  type: 'URL',
  text: 'Order Now',
  url: dynamicStorefrontUrl(),
  example: 'products/mango-pickle',
})

const shopFromWhatsApp = (): TemplateButton => ({
  type: 'URL',
  text: 'Shop From WhatsApp',
  url: shopFromWhatsAppUrl(),
})

const shopBestsellers = (): TemplateButton => ({
  type: 'URL',
  text: 'Shop Bestsellers',
  url: bestsellersUrl(),
})

/** Dynamic bestsellers path so we can append ?wcid= on send. */
const shopBestsellersDynamic = (): TemplateButton => ({
  type: 'URL',
  text: 'Shop Bestsellers',
  url: dynamicStorefrontUrl(),
  example: COLLECTION_ALL_PRODUCTS_PATH,
})

const trackOrder = (): TemplateButton => ({
  type: 'URL',
  text: 'Track Order',
  url: `${storefrontBaseUrl()}/account/orders`,
})

const shopNow = (): TemplateButton => ({
  type: 'URL',
  text: 'Shop Now',
  url: collectionAllProductsUrl(),
})

/** Same page as the storefront "Get this combo" button. */
const getThisCombo = (): TemplateButton => ({
  type: 'URL',
  text: 'Get this combo',
  url: collectionAllProductsUrl(),
})

const writeReview = (): TemplateButton => ({
  type: 'URL',
  text: 'Write a Review',
  url: `${WHATSAPP_LINK_ORIGIN}/review/{{1}}`,
  example: `${WHATSAPP_LINK_ORIGIN}/review/k3Xb9QmZ2a`,
})

const reorderNow = (): TemplateButton => ({
  type: 'URL',
  text: 'Reorder Now',
  url: `${WHATSAPP_LINK_ORIGIN}/reorder/{{1}}`,
  example: `${WHATSAPP_LINK_ORIGIN}/reorder/k3Xb9QmZ2a`,
})

/** The webhook's STOP keyword handler catches this reply. */
const stopReminders = (): TemplateButton => ({
  type: 'QUICK_REPLY',
  text: 'Stop reminders',
})

export const SHOPIFY_TEMPLATE_LIBRARY: readonly ShopifyTemplateRecipe[] = [
  {
    trigger_type: 'cart_abandoned',
    template_name: 'wacrm_cart_abandoned_v4',
    category: 'MARKETING',
    language: WACRM_TEMPLATE_LANGUAGE,
    body: `Namaste {{1}}! Aapka cart wait kar raha hai 🛒
{{2}} — abhi bhi available hai!

✅ Handmade, no chemical preservatives
✅ Buy 2 x 250g pickles — FREE shipping
✅ 10% OFF on ₹749+ | Free ship above ₹599

Complete purchase se order confirm karo.`,
    variables: ['customer_name', 'product_name'],
    default_delay_minutes: 20,
    header_type: 'image',
    footer_text: 'DivyaPrabha Foods',
    buttons: [completePurchase(), shopBestsellers()],
    button_url_sources: ['checkout_url', null],
    sample_values: { body: ['Jesal', 'Nani Trial Pack'] },
  },
  {
    trigger_type: 'cart_abandoned_step2',
    template_name: 'wacrm_cart_reminder_step2_v2',
    category: 'MARKETING',
    language: WACRM_TEMPLATE_LANGUAGE,
    body: `Jaldi karo {{1}}! 🔥
{{2}} mein se kuch fast moving hai.

✅ Buy 2 x 250g pickles — FREE shipping
✅ 10% OFF on orders ₹749+
✅ FREE shipping above ₹599

Order confirm karo — cart abhi saved hai.`,
    variables: ['customer_name', 'product_name'],
    default_delay_minutes: 180,
    header_type: 'image',
    footer_text: 'DivyaPrabha Foods',
    buttons: [completePurchase(), shopBestsellers()],
    button_url_sources: ['checkout_url', null],
    sample_values: { body: ['Jesal', 'Mango pickle'] },
  },
  {
    trigger_type: 'cart_abandoned_step3',
    template_name: 'wacrm_cart_reminder_step3_v2',
    category: 'MARKETING',
    language: WACRM_TEMPLATE_LANGUAGE,
    body: `Namaste {{1}}! Code {{3}} se abhi milega extra OFF! 🎁
{{2}} abhi bhi cart mein saved hai.

✅ Buy 2 x 250g pickles — FREE shipping
✅ 10% OFF on orders ₹749+
✅ FREE shipping above ₹599

Complete purchase pe code apply ho jayega.`,
    variables: ['customer_name', 'product_name', 'discount_code'],
    default_delay_minutes: 1440,
    header_type: 'image',
    footer_text: 'DivyaPrabha Foods',
    buttons: [completePurchase(), shopBestsellers()],
    button_url_sources: ['checkout_url', null],
    sample_values: { body: ['Jesal', 'Nani Trial Pack', 'WACRM10'] },
  },
  {
    trigger_type: 'cart_abandoned_step3',
    template_name: CART_STEP3_NO_CODE_TEMPLATE,
    category: 'MARKETING',
    language: WACRM_TEMPLATE_LANGUAGE,
    body: `Namaste {{1}}! 🎁
{{2}} abhi bhi cart mein saved hai.

✨ *10% Discount & FREE Shipping auto-applied at checkout!*

✅ Handmade, no chemical preservatives
✅ Fresh & hygienically packed

Complete Purchase pe tap karo aur order confirm karo.`,
    variables: ['customer_name', 'product_name'],
    default_delay_minutes: 1440,
    header_type: 'image',
    footer_text: 'DivyaPrabha Foods',
    buttons: [completePurchase(), shopBestsellers()],
    button_url_sources: ['checkout_url', null],
    sample_values: { body: ['Jesal', 'Nani Trial Pack'] },
  },
  {
    trigger_type: 'browse_abandoned',
    template_name: 'wacrm_browse_abandoned_v2',
    category: 'MARKETING',
    language: WACRM_TEMPLATE_LANGUAGE,
    body: `Abhi bhi soch rahe ho {{2}} ke baare mein, {{1}}? 🤔

✅ Handmade by didis — no chemical preservatives
✅ Buy 2 x 250g pickles — FREE shipping
✅ 10% OFF on ₹749+ | Free ship above ₹599

Try karo aur khud decide karo!`,
    variables: ['customer_name', 'product_name'],
    default_delay_minutes: 90,
    header_type: 'image',
    footer_text: 'DivyaPrabha Foods',
    buttons: [orderNow(), shopBestsellers()],
    button_url_sources: ['product_url', null],
    sample_values: { body: ['Jesal', 'Homemade Mango Pickle'] },
  },
  {
    trigger_type: 'visit_nudge',
    template_name: 'wacrm_visit_nudge_v1',
    category: 'MARKETING',
    language: WACRM_TEMPLATE_LANGUAGE,
    body: `Namaste {{1}}! Aap DivyaPrabha Foods pe aaye — bestsellers wait kar rahe hain 🛒

✅ Handmade pickles, no chemical preservatives
✅ Buy 2 x 250g — FREE shipping
✅ 10% OFF on ₹749+

Shop Bestsellers pe tap karo.`,
    variables: ['customer_name'],
    default_delay_minutes: 90,
    header_type: 'image',
    footer_text: 'DivyaPrabha Foods',
    buttons: [shopBestsellersDynamic()],
    button_url_sources: ['bestsellers'],
    sample_values: { body: ['Jesal'] },
  },
  {
    trigger_type: 'order_created',
    template_name: 'wacrm_order_confirmed_v2',
    category: 'UTILITY',
    language: WACRM_TEMPLATE_LANGUAGE,
    body: `Dhanyawad {{1}}! 🙏
Aapka order #{{2}} confirm ho gaya hai.

📦 Total: ₹{{3}}
Hum packing shuru kar rahe hain — tracking alag message mein aayegi.

✅ Fresh & hygienically packed
✅ Safe doorstep delivery`,
    variables: ['customer_name', 'order_number', 'total_price'],
    default_delay_minutes: 0,
    header_type: 'image',
    footer_text: 'DivyaPrabha Foods',
    buttons: [trackOrder(), shopFromWhatsApp()],
    button_url_sources: [null, null],
    sample_values: { body: ['Jesal', '1001', '599.00'] },
  },
  {
    trigger_type: 'order_created',
    template_name: 'wacrm_order_confirmed_v3',
    category: 'UTILITY',
    language: WACRM_TEMPLATE_LANGUAGE,
    body: `Dhanyawad {{1}}! 🙏
Aapka order #{{2}} confirm ho gaya hai.

🛍️ Items: {{3}}
📦 Total: ₹{{4}}

Hum packing shuru kar rahe hain — tracking alag message mein aayegi.

✅ Fresh & hygienically packed
✅ Safe doorstep delivery`,
    variables: ['customer_name', 'order_number', 'items_summary', 'total_price'],
    default_delay_minutes: 0,
    header_type: 'image',
    footer_text: 'DivyaPrabha Foods',
    buttons: [trackOrder(), shopFromWhatsApp()],
    button_url_sources: [null, null],
    sample_values: {
      body: ['Jesal', '1001', 'Gor Keri (500 g) × 1, Gunda Keri × 2', '599.00'],
    },
  },
  {
    trigger_type: 'order_fulfilled',
    template_name: 'wacrm_order_shipped_v3',
    category: 'UTILITY',
    language: WACRM_TEMPLATE_LANGUAGE,
    body: `Aapka order #{{2}} ship ho gaya hai, {{1}}! 🚚

🛍️ Items: {{3}}

Parcel abhi raste mein hai — delivery hone par alag message aayega.

✅ Freshness sealed
✅ Track button se live status dekho`,
    variables: ['customer_name', 'order_number', 'items_summary'],
    default_delay_minutes: 0,
    header_type: 'image',
    footer_text: 'DivyaPrabha Foods',
    buttons: [trackOrder(), shopFromWhatsApp()],
    button_url_sources: [null, null],
    sample_values: { body: ['Jesal', '1001', 'Gor Keri (500 g) × 1, Gunda Keri × 2'] },
  },
  {
    trigger_type: 'order_fulfilled',
    template_name: 'wacrm_order_shipped_v2',
    category: 'UTILITY',
    language: WACRM_TEMPLATE_LANGUAGE,
    body: `Aapka order #{{2}} ship ho gaya hai, {{1}}! 🚚

✅ Freshness sealed
✅ Contactless delivery
✅ Track button se live status dekho`,
    variables: ['customer_name', 'order_number'],
    default_delay_minutes: 0,
    header_type: 'image',
    footer_text: 'DivyaPrabha Foods',
    buttons: [trackOrder(), shopFromWhatsApp()],
    button_url_sources: [null, null],
    sample_values: { body: ['Jesal', '1001'] },
  },
  {
    trigger_type: 'order_delivered',
    template_name: 'wacrm_order_delivered_v2',
    category: 'UTILITY',
    language: WACRM_TEMPLATE_LANGUAGE,
    body: `Namaste {{1}}! Aapka order #{{2}} pahunch gaya! 🥭❤️

Fridge zaroori nahi — dry jar, sookhe chamach se nikalein, swad mahino tak rahega.

✅ Handmade, no chemical preservatives
✅ Koi sawal ho to yahin reply karein`,
    variables: ['customer_name', 'order_number'],
    default_delay_minutes: 0,
    header_type: 'image',
    footer_text: 'DivyaPrabha Foods',
    buttons: [
      {
        type: 'URL',
        text: 'Rate Your Order',
        url: shopFromWhatsAppUrl(),
      },
      shopFromWhatsApp(),
    ],
    button_url_sources: [null, null],
    sample_values: { body: ['Jesal', '1001'] },
  },
  {
    trigger_type: 'shipment_in_transit',
    template_name: 'wacrm_order_in_transit_v1',
    category: 'UTILITY',
    language: WACRM_TEMPLATE_LANGUAGE,
    body: `Namaste {{1}}! Order #{{2}} courier ke saath nikal gaya hai 🚚

Courier: {{3}}
AWB: {{4}}

✅ Freshness sealed
✅ Track button se live status dekho`,
    variables: ['customer_name', 'order_number', 'courier_name', 'awb'],
    default_delay_minutes: 0,
    header_type: 'image',
    footer_text: 'DivyaPrabha Foods',
    buttons: [trackOrder(), shopFromWhatsApp()],
    button_url_sources: [null, null],
    sample_values: { body: ['Jesal', '1001', 'Delhivery', '123456789012'] },
  },
  {
    trigger_type: 'shipment_ofd',
    template_name: 'wacrm_order_ofd_v1',
    category: 'UTILITY',
    language: WACRM_TEMPLATE_LANGUAGE,
    body: `Namaste {{1}}! Order #{{2}} aaj delivery ke liye nikal pada hai 🛵

Courier: {{3}} aaj doorstep pe aa sakta hai.

✅ Phone reachable rakhein
✅ Track button se rider status dekho`,
    variables: ['customer_name', 'order_number', 'courier_name'],
    default_delay_minutes: 0,
    header_type: 'image',
    footer_text: 'DivyaPrabha Foods',
    buttons: [trackOrder(), shopFromWhatsApp()],
    button_url_sources: [null, null],
    sample_values: { body: ['Jesal', '1001', 'Delhivery'] },
  },
  {
    trigger_type: 'shipment_ndr',
    template_name: 'wacrm_order_ndr_v1',
    category: 'UTILITY',
    language: WACRM_TEMPLATE_LANGUAGE,
    body: `Namaste {{1}}, order #{{2}} aaj deliver nahi ho paya 📦

Courier: {{3}} dobara attempt karega.

✅ Phone on rakhein
✅ Address clear rakhein
✅ Reply karke next slot bata sakte hain`,
    variables: ['customer_name', 'order_number', 'courier_name'],
    default_delay_minutes: 0,
    header_type: 'image',
    footer_text: 'DivyaPrabha Foods',
    buttons: [
      { type: 'QUICK_REPLY', text: 'Try today' },
      { type: 'QUICK_REPLY', text: 'Reschedule' },
    ],
    button_url_sources: [null, null],
    sample_values: { body: ['Jesal', '1001', 'Delhivery'] },
  },
  {
    trigger_type: 'shipment_delayed',
    template_name: 'wacrm_order_delayed_v1',
    category: 'UTILITY',
    language: WACRM_TEMPLATE_LANGUAGE,
    body: `Namaste {{1}}, order #{{2}} mein thoda delay ho gaya hai 🙏

Courier: {{3}}
Parcel raste mein hai — hum courier se follow up kar rahe hain aur jaldi deliver karwayenge.

✅ Track button se live status dekho
✅ Koi sawal ho to yahin reply karein`,
    variables: ['customer_name', 'order_number', 'courier_name'],
    default_delay_minutes: 0,
    header_type: 'image',
    footer_text: 'DivyaPrabha Foods',
    buttons: [trackOrder(), shopFromWhatsApp()],
    button_url_sources: [null, null],
    sample_values: { body: ['Jesal', '1001', 'Ekart Surface'] },
  },
  {
    trigger_type: 'order_created',
    template_name: 'wacrm_cod_confirmation_v2',
    category: 'UTILITY',
    language: WACRM_TEMPLATE_LANGUAGE,
    body: `Namaste {{1}}! Aapka COD order #{{2}} of ₹{{3}} almost ready hai 😍

Confirm karein taaki packing aaj lock ho jaye.

✅ Fresh & hygienically packed
✅ 100% natural ingredients

Neeche Yes dabayein — Cancel se order ruk jayega.`,
    variables: ['customer_name', 'order_number', 'total_price'],
    default_delay_minutes: 0,
    header_type: 'image',
    footer_text: 'DivyaPrabha Foods',
    buttons: [
      { type: 'QUICK_REPLY', text: 'Yes, confirm order' },
      { type: 'QUICK_REPLY', text: 'Cancel order' },
    ],
    button_url_sources: [null, null],
    sample_values: { body: ['Jesal', '1001', '599.00'] },
  },
  {
    trigger_type: 'broadcast',
    template_name: 'wacrm_festival_broadcast_v2',
    category: 'MARKETING',
    language: WACRM_TEMPLATE_LANGUAGE,
    body: `Namaste {{1}}! Festival ka swad ghar le aao! 🎁
DivyaPrabha handmade pickles — gift-ready packing.

✅ Buy 2 x 250g pickles — FREE shipping
✅ 10% OFF on orders ₹749+
✅ FREE shipping above ₹599

Shop Now se all products dekho.`,
    variables: ['customer_name'],
    default_delay_minutes: 0,
    header_type: 'image',
    footer_text: 'DivyaPrabha Foods',
    buttons: [shopNow(), shopFromWhatsApp()],
    button_url_sources: [null, null],
    sample_values: { body: ['Jesal'] },
  },
  {
    trigger_type: 'shopify_customer_created',
    template_name: 'wacrm_shop_now_followup_v1',
    category: 'MARKETING',
    language: WACRM_TEMPLATE_LANGUAGE,
    body: `Namaste {{1}}! 🛒
Pickles abhi bhi wait kar rahe hain — WhatsApp se order karo.

✅ Buy 2 x 250g pickles — FREE shipping
✅ 10% OFF on orders ₹749+
✅ Handmade, gift-ready packing

Shop Now pe tap karo aur ghar pe mangwao.`,
    variables: ['customer_name'],
    default_delay_minutes: 300,
    header_type: 'image',
    footer_text: 'DivyaPrabha Foods',
    buttons: [shopNow(), shopFromWhatsApp()],
    button_url_sources: [null, null],
    sample_values: { body: ['Jesal'] },
  },
  {
    trigger_type: 'order_review_request',
    template_name: REVIEW_REQUEST_TEMPLATE,
    category: 'UTILITY',
    language: WACRM_TEMPLATE_LANGUAGE,
    body: `Namaste {{1}}! 🙏
Order #{{2}} mil gaya hoga — swad kaisa laga?

🥭 {{3}}

Aapka review doosre parivaron ko sahi achaar chunne mein madad karta hai, aur hamari didis ka hausla badhata hai.

⭐ Sirf 1 minute — Write a Review pe tap karein.`,
    variables: ['customer_name', 'order_number', 'review_products'],
    default_delay_minutes: 1440,
    header_type: 'image',
    footer_text: 'DivyaPrabha Foods',
    buttons: [writeReview()],
    button_url_sources: ['followup_token'],
    sample_values: { body: ['Jesal', '1017', 'Gunda Keri aur Gor Keri'] },
  },
  {
    trigger_type: 'order_review_reminder',
    template_name: REVIEW_REMINDER_TEMPLATE,
    category: 'UTILITY',
    language: WACRM_TEMPLATE_LANGUAGE,
    body: `Namaste {{1}}, ek chhoti si request 🙏
{{2}} ke baare mein aapki raay abhi tak nahi mili.

Ek line ka honest review bhi hamare liye bahut keemti hai aur doosre customers ki madad karta hai.

⭐ Write a Review pe tap karein. Dhanyawad!`,
    variables: ['customer_name', 'review_products'],
    default_delay_minutes: 4320,
    header_type: 'image',
    footer_text: 'DivyaPrabha Foods',
    buttons: [writeReview()],
    button_url_sources: ['followup_token'],
    sample_values: { body: ['Jesal', 'Gor Keri'] },
  },
  {
    trigger_type: 'order_refill',
    template_name: REFILL_REMINDER_TEMPLATE,
    category: 'MARKETING',
    language: WACRM_TEMPLATE_LANGUAGE,
    body: `Namaste {{1}}! 🥭
{{2}} ka jar khatam hone wala hoga na? 😋

Fresh batch taiyaar hai — ek tap mein wahi order dobara karein.

✅ Handmade, no chemical preservatives
✅ Buy 2 x 250g pickles — FREE shipping
✅ 10% OFF on ₹749+ | Free ship above ₹599

Reorder Now pe tap karein.`,
    variables: ['customer_name', 'product_names'],
    default_delay_minutes: 30 * 1440,
    header_type: 'image',
    footer_text: 'DivyaPrabha Foods',
    buttons: [reorderNow(), stopReminders()],
    button_url_sources: ['followup_token', null],
    sample_values: { body: ['Jesal', 'Gunda Keri aur Gor Keri'] },
  },
  {
    trigger_type: 'order_refill_followup',
    template_name: REFILL_FOLLOWUP_TEMPLATE,
    category: 'MARKETING',
    language: WACRM_TEMPLATE_LANGUAGE,
    body: `Namaste {{1}}! Ghar mein achaar khatam to nahi ho gaya? 🫙
{{2}} — wahi ghar jaisa swad, fresh batch mein.

✅ Handmade by didis, no chemical preservatives
✅ 10% OFF on ₹749+ | Free ship above ₹599

Reorder Now se ek tap mein wahi order dobara mangwayein.`,
    variables: ['customer_name', 'product_names'],
    default_delay_minutes: 45 * 1440,
    header_type: 'image',
    footer_text: 'DivyaPrabha Foods',
    buttons: [reorderNow(), stopReminders()],
    button_url_sources: ['followup_token', null],
    sample_values: { body: ['Jesal', 'Gunda Keri aur Gor Keri'] },
  },
  {
    trigger_type: 'no_purchase_offer',
    template_name: NO_PURCHASE_OFFER_TEMPLATE,
    category: 'MARKETING',
    language: WACRM_TEMPLATE_LANGUAGE,
    body: `Namaste {{1}}! 🙏 Abhi tak order nahi hua, isliye aapke liye yeh special offer hai 🎁

🏷️ Code: DF10
Checkout pe DF10 lagao. ₹749 ya usse zyada ke order par 10% OFF ✨

Abhi chal rahe offers:
🚚 FREE shipping ₹599+
💰 10% OFF ₹749+
🫙 ₹1,800+ par 1 FREE 100 g pickle
🎁 ₹3,000+ par 2 FREE 100 g pickles

🥭 Handmade Saurashtra pickles, no chemical preservatives.
Shop Now se order karo 🛒`,
    variables: ['customer_name'],
    default_delay_minutes: 1440,
    header_type: 'image',
    header_media_url: 'https://whatsapp.arhamtechnology.com/whatsapp-headers/marketing-hero.jpg',
    footer_text: 'DivyaPrabha Foods',
    buttons: [shopNow(), stopReminders()],
    button_url_sources: [null, null],
    sample_values: { body: ['Jesal'] },
  },
  {
    trigger_type: 'no_purchase_combo',
    template_name: NO_PURCHASE_COMBO_TEMPLATE,
    category: 'MARKETING',
    language: WACRM_TEMPLATE_LANGUAGE,
    body: `Namaste {{1}}! 🙏 3 bestsellers, ek combo 🥭

🫙 Gunda Keri, Gor Keri aur Special Mango — 3 x 250 g jars.
💰 Combo price ₹1,078. MRP ₹1,497. Aap ₹419 bachate ho 🎉
🚚 FREE shipping. Cash on delivery available.
✨ DF10 se 10% off already applied.

Get this combo pe tap karo, phir payment page khulega 🛒`,
    variables: ['customer_name'],
    default_delay_minutes: 1440,
    header_type: 'image',
    header_media_url: 'https://whatsapp.arhamtechnology.com/whatsapp-headers/bestseller-combo.jpg',
    footer_text: 'DivyaPrabha Foods',
    buttons: [getThisCombo(), stopReminders()],
    button_url_sources: [null, null],
    sample_values: { body: ['Jesal'] },
  },
]

export function recipeByName(
  name: string,
): ShopifyTemplateRecipe | undefined {
  const canonical = canonicalRecipeName(name)
  return SHOPIFY_TEMPLATE_LIBRARY.find(
    (r) => r.template_name === name || r.template_name === canonical,
  )
}

const ORDER_RECIPE_TRIGGERS: ReadonlySet<ShopifyRecipeTrigger> = new Set([
  'order_created',
  'order_fulfilled',
  'order_delivered',
  'shipment_in_transit',
  'shipment_ofd',
  'shipment_ndr',
  'shipment_delayed',
  'order_review_request',
  'order_review_reminder',
  'order_refill',
  'order_refill_followup',
])

/** Order / shipment templates must show the ordered product (or the brand), never a cart or catalog pick. */
export function isOrderTemplateName(name: string | null | undefined): boolean {
  if (!name) return false
  const recipe = recipeByName(name)
  if (recipe) return ORDER_RECIPE_TRIGGERS.has(recipe.trigger_type)
  return /^wacrm_(order|cod)_/i.test(name)
}

/** Rebuild header + CTA chrome for an inbox bubble (payload, catalog, or recipe). */
export function inboxTemplateCustomerView(
  message: {
    template_name?: string | null
    media_url?: string | null
    template_payload?: TemplateCustomerView | null
  },
  catalog?: {
    header_type?: 'text' | 'image' | 'video' | 'document' | null
    header_content?: string | null
    header_media_url?: string | null
    footer_text?: string | null
    buttons?: TemplateButton[] | null
  } | null,
): TemplateCustomerView {
  const recipe = message.template_name
    ? recipeByName(message.template_name)
    : undefined
  const payload = message.template_payload
  const headerType =
    payload?.header_type || catalog?.header_type || recipe?.header_type
  const buttons =
    payload?.buttons?.length
      ? payload.buttons
      : catalog?.buttons?.length
        ? catalog.buttons
        : recipe?.buttons
  const footer =
    payload?.footer_text || catalog?.footer_text || recipe?.footer_text
  const headerText = payload?.header_text || catalog?.header_content || undefined
  const imageUrl =
    message.media_url ||
    payload?.header_media_url ||
    catalog?.header_media_url ||
    (headerType === 'image' || headerType === 'video' || headerType === 'document'
      ? defaultHeaderImageUrl()
      : undefined)
  return {
    header_type: headerType,
    header_media_url: imageUrl,
    header_text: headerText,
    footer_text: footer,
    buttons,
  }
}

export function recipeToDraftInsert(
  recipe: ShopifyTemplateRecipe,
  accountId: string,
  userId: string,
): Record<string, unknown> {
  return {
    account_id: accountId,
    user_id: userId,
    name: recipe.template_name,
    category: recipe.category === 'UTILITY' ? 'Utility' : 'Marketing',
    language: recipe.language,
    header_type: recipe.header_type,
    header_media_url: recipe.header_media_url || defaultHeaderImageUrl(),
    body_text: recipe.body,
    footer_text: recipe.footer_text ?? null,
    buttons: recipe.buttons,
    sample_values: recipe.sample_values,
    status: 'DRAFT',
    updated_at: new Date().toISOString(),
  }
}

/** Used by tests and install to catch Meta-invalid copy before submit. */
export function assertRecipeMetaSafe(recipe: ShopifyTemplateRecipe): void {
  const indices = extractVariableIndices(recipe.body)
  for (let i = 0; i < indices.length; i++) {
    if (indices[i] !== i + 1) {
      throw new Error(`${recipe.template_name}: body variables must be contiguous`)
    }
  }
  if (indices.length !== recipe.variables.length) {
    throw new Error(
      `${recipe.template_name}: variables[] length must match body {{n}} count`,
    )
  }
  if (recipe.body.length > 1024) {
    throw new Error(`${recipe.template_name}: body exceeds 1024 chars`)
  }
  if ((recipe.footer_text?.length ?? 0) > 60) {
    throw new Error(`${recipe.template_name}: footer exceeds 60 chars`)
  }
  if (recipe.buttons.length !== recipe.button_url_sources.length) {
    throw new Error(`${recipe.template_name}: button_url_sources length mismatch`)
  }
  for (const b of recipe.buttons) {
    if (b.text.length > 25) {
      throw new Error(`${recipe.template_name}: button "${b.text}" exceeds 25 chars`)
    }
  }
  if (recipe.body.trim().startsWith('{{')) {
    throw new Error(
      `${recipe.template_name}: body cannot start with a variable (Meta rule)`,
    )
  }
  if (recipe.body.trim().endsWith('}}')) {
    throw new Error(
      `${recipe.template_name}: body cannot end with a variable (Meta rule)`,
    )
  }
}
