import type { SupabaseClient } from '@supabase/supabase-js'
import { formatItemsSummary } from './product-image'
import { isShopifyCodOrder } from './order-notify'
import { toMetaPhone } from '@/lib/whatsapp/phone-utils'

export const OWNER_ORDER_TEMPLATE = 'wacrm_owner_new_order_v1'
/** v1 sat in Meta review (7 variables, little fixed text); v2 greets the owner by name. */
export const OWNER_ORDER_TEMPLATE_V2 = 'wacrm_owner_new_order_v2'
/** v3 keeps the v2 variables and adds a packing emoji on every order line. */
export const OWNER_ORDER_TEMPLATE_V3 = 'wacrm_owner_new_order_v3'
/** v4 adds Source and Tags as their own lines. */
export const OWNER_ORDER_TEMPLATE_V4 = 'wacrm_owner_new_order_v4'

const DEFAULT_OWNER_RECIPIENTS =
  'Vidhi:9004300378,Naman Boss:9029498911,Jesal:9769104020,Ashvin:9820368269,Sukesha:9930409074'

/** Submitted to Meta as a UTILITY template; {{n}} order matches ownerOrderAlertParams. */
export const OWNER_ORDER_TEMPLATE_BODY = [
  'New order received 🛒',
  '',
  'Order: {{1}}',
  'Customer: {{2}}',
  'Mobile: {{3}}',
  'Items: {{4}}',
  'Total: {{5}}',
  'Payment: {{6}}',
  'Ship to: {{7}}',
  '',
  'Please pack and dispatch this order.',
].join('\n')

export const OWNER_ORDER_TEMPLATE_SAMPLE = [
  'DP/26/1017',
  'Sudha Balachandran',
  '+91 98215 14956',
  'Gunda Keri | Lasode ka Achar (250 g) × 1, Gor Keri | Jaggery Mango Achar (250 g) × 1',
  '₹718.20',
  'Paid online',
  'Sai Villa, 20 Union Park, Sion Trombay Road, Chembur, Mumbai, Maharashtra 400071',
]

/** {{1}} is the owner's name; {{2}}–{{8}} are ownerOrderAlertParams. */
export const OWNER_ORDER_TEMPLATE_V2_BODY = [
  'Hi {{1}}, a new order has been placed on DivyaPrabha Foods 🛒',
  '',
  'Order: {{2}}',
  'Customer: {{3}}',
  'Mobile: {{4}}',
  'Items: {{5}}',
  'Total: {{6}}',
  'Payment: {{7}}',
  'Ship to: {{8}}',
  '',
  'Please pack this order and dispatch it within 24 hours. Reply here if anything about the order is unclear.',
].join('\n')

export const OWNER_ORDER_TEMPLATE_V2_FOOTER = 'DivyaPrabha Foods order alert'

export const OWNER_ORDER_TEMPLATE_V2_SAMPLE = ['Vidhi', ...OWNER_ORDER_TEMPLATE_SAMPLE]

export const OWNER_ORDER_TEMPLATE_V3_BODY = [
  '🎉 Hi {{1}}, a new order just came in on DivyaPrabha Foods! 🛒',
  '',
  '🧾 Order: {{2}}',
  '👤 Customer: {{3}}',
  '📱 Mobile: {{4}}',
  '🫙 Items: {{5}}',
  '💰 Total: {{6}}',
  'Payment: {{7}}',
  '📍 Ship to: {{8}}',
  '',
  '📦 Please pack this order and dispatch it within 24 hours. ⏰',
  '💬 Reply here if anything about the order is unclear. 🙏',
].join('\n')

export const OWNER_ORDER_TEMPLATE_V3_FOOTER = 'DivyaPrabha Foods order alert'

export const OWNER_ORDER_TEMPLATE_V3_SAMPLE = [
  'Vidhi',
  ...OWNER_ORDER_TEMPLATE_SAMPLE.slice(0, 5),
  '💳 Paid online',
  OWNER_ORDER_TEMPLATE_SAMPLE[6],
]

export const OWNER_ORDER_TEMPLATE_V4_BODY = [
  '🎉 Hi {{1}}, a new order just came in on DivyaPrabha Foods! 🛒',
  '',
  '🧾 Order: {{2}}',
  '👤 Customer: {{3}}',
  '📱 Mobile: {{4}}',
  '🫙 Items: {{5}}',
  '💰 Total: {{6}}',
  'Payment: {{7}}',
  '📍 Ship to: {{8}}',
  '📣 Source: {{9}}',
  '🏷️ Tags: {{10}}',
  '',
  '📦 Please pack this order and dispatch it within 24 hours. ⏰',
  '💬 Reply here if anything about the order is unclear. 🙏',
].join('\n')

export const OWNER_ORDER_TEMPLATE_V4_FOOTER = 'DivyaPrabha Foods order alert'

export const OWNER_ORDER_TEMPLATE_V4_SAMPLE = [
  ...OWNER_ORDER_TEMPLATE_V3_SAMPLE,
  'facebook / paid',
  'Magic, upi',
]

export interface OwnerRecipient {
  name: string
  phone: string
}

/**
 * `SHOPIFY_OWNER_ALERT_PHONES` (comma separated `Name:phone` or bare
 * phone) or the three store owners. Bare phones are greeted as "Team".
 */
export function ownerAlertRecipients(): OwnerRecipient[] {
  const raw = process.env.SHOPIFY_OWNER_ALERT_PHONES || DEFAULT_OWNER_RECIPIENTS
  const out: OwnerRecipient[] = []
  for (const entry of raw.split(',')) {
    const [maybeName, maybePhone] = entry.includes(':') ? entry.split(':') : ['', entry]
    const phone = toMetaPhone((maybePhone || '').trim())
    if (!phone || out.some((r) => r.phone === phone)) continue
    out.push({ name: maybeName.trim() || 'Team', phone })
  }
  return out
}

export function ownerAlertPhones(): string[] {
  return ownerAlertRecipients().map((r) => r.phone)
}

/** Store owners get order alerts only — never promotional / marketing templates. */
export function isStoreOwnerPhone(phone?: string | null): boolean {
  const normalized = toMetaPhone(phone)
  if (!normalized) return false
  return ownerAlertPhones().some((owner) => owner === normalized)
}

type Rec = Record<string, unknown>
const rec = (v: unknown): Rec => (v && typeof v === 'object' ? (v as Rec) : {})
const str = (v: unknown): string => (v == null ? '' : String(v).trim())

/** Meta rejects template parameters with newlines, tabs, or 4+ spaces, and empty values. */
function param(value: string, max = 300): string {
  const s = value.replace(/\s+/g, ' ').trim()
  if (!s) return '-'
  return s.length > max ? `${s.slice(0, max - 1)}…` : s
}

function displayPhone(raw: string): string {
  const digits = toMetaPhone(raw)
  if (digits.length === 12 && digits.startsWith('91')) {
    return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`
  }
  return digits ? `+${digits}` : ''
}

function paymentLabel(order: Rec): string {
  if (isShopifyCodOrder(order)) return 'Cash on Delivery'
  const status = str(order.financial_status).toLowerCase()
  if (status === 'paid') return 'Paid online'
  if (!status) return ''
  return status.charAt(0).toUpperCase() + status.slice(1).replace(/_/g, ' ')
}

function noteMap(order: Rec): Record<string, string> {
  const out: Record<string, string> = {}
  if (!Array.isArray(order.note_attributes)) return out
  for (const row of order.note_attributes) {
    const item = rec(row)
    const name = str(item.name).toLowerCase()
    const value = str(item.value)
    if (name && value) out[name] = value
  }
  return out
}

function hostOf(raw: string): string {
  try {
    const url = new URL(raw.startsWith('http') ? raw : `https://${raw}`)
    return url.hostname.replace(/^www\./, '')
  } catch {
    return raw
  }
}

function usableUtm(source?: string): boolean {
  return !!source && !/^\(?(direct|none)\)?$/i.test(source)
}

/** Razorpay stores `utm_source:facebook||utm_medium:paid` on the order. */
function utmFromPacked(raw?: string): { source: string; medium: string } {
  const out = { source: '', medium: '' }
  if (!raw) return out
  for (const part of raw.split('||')) {
    const [key, ...rest] = part.split(':')
    const value = rest.join(':').trim()
    if (key.trim() === 'utm_source') out.source = value
    if (key.trim() === 'utm_medium') out.medium = value
  }
  return out
}

function formatSource(source: string, medium?: string): string {
  return medium && !/^\(?(direct|none)\)?$/i.test(medium) ? `${source} / ${medium}` : source
}

/** Traffic / checkout source owners can read. Numeric app ids are not useful. */
export function ownerOrderSource(payload: unknown): string {
  const order = rec(payload)
  const notes = noteMap(order)
  const packed = utmFromPacked(notes.rzp_3p_utm)
  const utmSource = notes.utm_source || packed.source
  const utmMedium = notes.utm_medium || packed.medium
  if (usableUtm(utmSource)) return formatSource(utmSource, utmMedium)
  const tracked = notes.dp_last_source || notes.dp_first_source
  if (tracked) return tracked
  const sourceName = str(order.source_name)
  if (sourceName && !/^\d+$/.test(sourceName)) {
    return sourceName.toLowerCase() === 'web' ? 'Online store' : sourceName
  }
  const referring = str(order.referring_site) || notes.dp_last_referrer || notes.dp_first_referrer
  if (referring) return hostOf(referring)
  if (notes['paid via']) return notes['paid via']
  if (utmSource) return formatSource(utmSource, utmMedium)
  return 'Online store'
}

function splitTags(raw: string): string[] {
  return raw
    .split(',')
    .map((tag) => tag.trim())
    .filter((tag) => tag && !/^pg:/i.test(tag))
}

/** Shopify order tags, customer tags, and any CRM tags, without payment-id noise. */
export function ownerOrderTags(payload: unknown, extraTags: string[] = []): string {
  const order = rec(payload)
  const customer = rec(order.customer)
  const seen = new Set<string>()
  const tags: string[] = []
  for (const tag of [...splitTags(str(order.tags)), ...splitTags(str(customer.tags)), ...extraTags]) {
    const key = tag.toLowerCase()
    if (!tag || seen.has(key)) continue
    seen.add(key)
    tags.push(tag)
  }
  return tags.join(', ')
}

async function crmTagsForShopifyOrder(
  db: SupabaseClient,
  accountId: string,
  shopifyOrderId: string,
): Promise<string[]> {
  const { data: order } = await db
    .from('shopify_orders')
    .select('contact_id')
    .eq('account_id', accountId)
    .eq('shopify_order_id', shopifyOrderId)
    .maybeSingle()
  if (!order?.contact_id) return []
  const { data: links } = await db
    .from('contact_tags')
    .select('tags(name)')
    .eq('contact_id', order.contact_id)
  const names: string[] = []
  for (const link of links || []) {
    const tag = (link as { tags?: { name?: string } | { name?: string }[] | null }).tags
    const name = Array.isArray(tag) ? tag[0]?.name : tag?.name
    if (name) names.push(name)
  }
  return names
}

export function ownerOrderAlertParams(
  payload: unknown,
  fallback: { customerName?: string; phone?: string } = {},
): string[] {
  const order = rec(payload)
  const shipping = rec(order.shipping_address)
  const billing = rec(order.billing_address)
  const customer = rec(order.customer)
  const address = Object.keys(shipping).length ? shipping : billing

  const name =
    str(order.name) || (order.order_number != null ? `#${str(order.order_number)}` : '')
  const customerName =
    [str(address.first_name), str(address.last_name)].filter(Boolean).join(' ') ||
    [str(customer.first_name), str(customer.last_name)].filter(Boolean).join(' ') ||
    fallback.customerName ||
    ''
  const phone = displayPhone(
    str(order.phone) || str(address.phone) || str(customer.phone) || fallback.phone || '',
  )
  const total = Number(order.total_price)
  const currency = str(order.currency) || 'INR'
  const totalLabel = Number.isFinite(total)
    ? `${currency === 'INR' ? '₹' : `${currency} `}${total.toFixed(2)}`
    : ''
  const shipTo = [
    str(address.address1),
    str(address.address2),
    str(address.city),
    [str(address.province), str(address.zip)].filter(Boolean).join(' '),
  ]
    .filter(Boolean)
    .join(', ')

  return [
    param(name),
    param(customerName),
    param(phone),
    param(formatItemsSummary(order.line_items, 8), 600),
    param(totalLabel),
    param(paymentLabel(order)),
    param(shipTo),
    param(ownerOrderSource(order)),
    param(ownerOrderTags(order)),
  ]
}

function withEmoji(emoji: string, value: string): string {
  const text = String(value || '').trim()
  if (!text || text === '-') return text || '-'
  return text.startsWith(emoji) ? text : `${emoji} ${text}`
}

function paymentEmoji(payment: string): string {
  return /cash on delivery|\bcod\b/i.test(payment) ? '💵' : '💳'
}

/**
 * v1/v2 bodies have plain labels, so the values carry the emojis.
 * v3 already labels each line, so only payment gets a COD/online mark.
 */
export function decorateOwnerOrderParams(
  params: string[],
  opts: { bodyHasFieldEmojis?: boolean } = {},
): string[] {
  const [order, customer, mobile, items, total, payment, shipTo] = params
  const paid = withEmoji(paymentEmoji(payment || ''), payment || '-')
  if (opts.bodyHasFieldEmojis) {
    return [order, customer, mobile, items, total, paid, shipTo]
  }
  return [
    withEmoji('🧾', order),
    withEmoji('👤', customer),
    withEmoji('📱', mobile),
    withEmoji('🫙', items),
    withEmoji('💰', total),
    paid,
    withEmoji('📍', shipTo),
  ]
}

/** v4 has Source/Tags lines. Older approved templates append them to Ship to. */
export function ownerParamsForTemplate(templateName: string, params: string[]): string[] {
  const core = params.slice(0, 7)
  const source = params[7] || '-'
  const tags = params[8] || '-'
  if (templateName === OWNER_ORDER_TEMPLATE_V4) {
    return [
      ...decorateOwnerOrderParams(core, { bodyHasFieldEmojis: true }),
      withEmoji('📣', source),
      withEmoji('🏷️', tags),
    ]
  }
  const decorated = decorateOwnerOrderParams(core, {
    bodyHasFieldEmojis: templateName === OWNER_ORDER_TEMPLATE_V3,
  })
  decorated[6] = param(
    `${decorated[6] || '-'} | 📣 Source: ${source} | 🏷️ Tags: ${tags}`,
    500,
  )
  return decorated
}

async function ownerContactId(
  db: SupabaseClient,
  accountId: string,
  userId: string,
  owner: OwnerRecipient,
): Promise<string | null> {
  const { phone } = owner
  const local = phone.startsWith('91') ? phone.slice(2) : phone
  const { data: existing } = await db
    .from('contacts')
    .select('id, name')
    .eq('account_id', accountId)
    .in('phone', [phone, `+${phone}`, local])
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  if (existing?.id) {
    const patch: Record<string, unknown> = {
      marketing_opt_in: false,
      whatsapp_marketing_opt_in: false,
      marketing_opt_out_at: new Date().toISOString(),
    }
    if (!existing.name || existing.name === 'Store owner') {
      patch.name = owner.name
    }
    await db.from('contacts').update(patch).eq('id', existing.id)
    return existing.id
  }
  const { data: created, error } = await db
    .from('contacts')
    .insert({
      account_id: accountId,
      user_id: userId,
      phone,
      name: owner.name,
      marketing_opt_in: false,
      whatsapp_marketing_opt_in: false,
      marketing_opt_out_at: new Date().toISOString(),
    })
    .select('id')
    .single()
  if (error) {
    console.error('[owner-order-alert] contact insert failed:', phone, error.message)
    return null
  }
  return created.id
}

/** v3 when approved, else v2, else v1, else null. */
export function pickOwnerTemplate(
  statuses: Array<{ name: string; status: string | null }>,
): string | null {
  const approved = new Set(
    statuses.filter((t) => String(t.status || '').toUpperCase() === 'APPROVED').map((t) => t.name),
  )
  if (approved.has(OWNER_ORDER_TEMPLATE_V4)) return OWNER_ORDER_TEMPLATE_V4
  if (approved.has(OWNER_ORDER_TEMPLATE_V3)) return OWNER_ORDER_TEMPLATE_V3
  if (approved.has(OWNER_ORDER_TEMPLATE_V2)) return OWNER_ORDER_TEMPLATE_V2
  if (approved.has(OWNER_ORDER_TEMPLATE)) return OWNER_ORDER_TEMPLATE
  return null
}

/**
 * Queue the "new order" WhatsApp to every owner number, once per order.
 * Skipped until a template is APPROVED on the account. Never throws.
 */
export async function enqueueOwnerOrderAlerts(
  db: SupabaseClient,
  args: { accountId: string; userId: string; shopifyOrderId: string; params: string[] },
): Promise<string[]> {
  const jobIds: string[] = []
  try {
    const { data: templates } = await db
      .from('message_templates')
      .select('name, status')
      .eq('account_id', args.accountId)
      .in('name', [
        OWNER_ORDER_TEMPLATE,
        OWNER_ORDER_TEMPLATE_V2,
        OWNER_ORDER_TEMPLATE_V3,
        OWNER_ORDER_TEMPLATE_V4,
      ])
    const templateName = pickOwnerTemplate(templates || [])
    if (!templateName) {
      console.warn(`[owner-order-alert] no approved owner template; skipped order ${args.shopifyOrderId}`)
      return jobIds
    }
    const crmTags = await crmTagsForShopifyOrder(db, args.accountId, args.shopifyOrderId)
    const params = [...args.params]
    if (crmTags.length) {
      const merged = ownerOrderTags(
        { tags: params[8] && params[8] !== '-' ? params[8] : '', customer: { tags: '' } },
        crmTags,
      )
      params[8] = merged || '-'
    }
    const orderParams = ownerParamsForTemplate(templateName, params)

    for (const owner of ownerAlertRecipients()) {
      const { phone } = owner
      const contactId = await ownerContactId(db, args.accountId, args.userId, owner)
      if (!contactId) continue
      const { data: job, error } = await db
        .from('whatsapp_send_jobs')
        .insert({
          account_id: args.accountId,
          contact_id: contactId,
          template_name: templateName,
          template_params:
            templateName === OWNER_ORDER_TEMPLATE
              ? orderParams
              : [owner.name, ...orderParams],
          status: 'pending',
          run_at: new Date().toISOString(),
          idempotency_key: `owner_new_order:${args.shopifyOrderId}:${phone}`,
        })
        .select('id')
        .single()
      if (job?.id) jobIds.push(job.id)
      else if (error && !/duplicate key|23505/i.test(`${error.code} ${error.message}`)) {
        console.error('[owner-order-alert] job insert failed:', phone, error.message)
      }
    }
  } catch (err) {
    console.error(
      '[owner-order-alert] failed:',
      err instanceof Error ? err.message : err,
    )
  }
  return jobIds
}
