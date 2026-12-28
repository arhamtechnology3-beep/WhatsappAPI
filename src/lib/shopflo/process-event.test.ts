import { beforeEach, describe, expect, it, vi } from 'vitest'
import { processShopfloWebhookPayload } from './process-event'

const matchOrCreateShopifyContact = vi.fn()
const createOrUpdateShopifyDeal = vi.fn()
const initializeCheckoutRecoverySequence = vi.fn()
const moveDealToStageName = vi.fn()
const getShopifyAccountContext = vi.fn()
const paidCartShouldNotNudge = vi.fn()
const tagShopfloContact = vi.fn()

vi.mock('./tag', () => ({
  tagShopfloContact: (...args: unknown[]) => tagShopfloContact(...args),
}))

vi.mock('@/lib/shopify/shopify-helper', () => ({
  getShopifyAccountContext: (...args: unknown[]) =>
    getShopifyAccountContext(...args),
  matchOrCreateShopifyContact: (...args: unknown[]) =>
    matchOrCreateShopifyContact(...args),
  createOrUpdateShopifyDeal: (...args: unknown[]) =>
    createOrUpdateShopifyDeal(...args),
  initializeCheckoutRecoverySequence: (...args: unknown[]) =>
    initializeCheckoutRecoverySequence(...args),
  moveDealToStageName: (...args: unknown[]) => moveDealToStageName(...args),
}))

vi.mock('@/lib/shopify/checkout-already-paid', () => ({
  paidCartShouldNotNudge: (...args: unknown[]) => paidCartShouldNotNudge(...args),
}))

function chainable(result: { data?: unknown; error?: unknown } = { data: null }) {
  const api: Record<string, unknown> = {}
  const self = () => api
  for (const m of [
    'select',
    'eq',
    'neq',
    'gte',
    'in',
    'order',
    'update',
    'insert',
    'upsert',
  ]) {
    api[m] = vi.fn(self)
  }
  api.maybeSingle = vi.fn(async () => result)
  api.single = vi.fn(async () => result)
  // terminal thenable for await supabase.from(...).upsert(...)
  api.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve(result).then(resolve)
  return api
}

function makeSupabase() {
  const from = vi.fn(() => chainable({ data: null, error: null }))
  return { from } as unknown as import('@supabase/supabase-js').SupabaseClient
}

describe('processShopfloWebhookPayload', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getShopifyAccountContext.mockResolvedValue({
      accountId: 'acc-1',
      userId: 'user-1',
    })
    matchOrCreateShopifyContact.mockResolvedValue({
      id: 'contact-1',
      name: 'Ada',
      phone: '919000000000',
    })
    createOrUpdateShopifyDeal.mockResolvedValue('deal-1')
    paidCartShouldNotNudge.mockResolvedValue(false)
    initializeCheckoutRecoverySequence.mockResolvedValue(undefined)
    moveDealToStageName.mockResolvedValue(undefined)
    tagShopfloContact.mockResolvedValue(undefined)
  })

  it('skips when no phone', async () => {
    const result = await processShopfloWebhookPayload(makeSupabase(), {
      event_name: 'store_page_view',
      eventPayload: { userData: { email: 'only@email.com' } },
    })
    expect(result).toMatchObject({ ok: true, skipped: true, reason: 'no_phone' })
    expect(matchOrCreateShopifyContact).not.toHaveBeenCalled()
    expect(tagShopfloContact).not.toHaveBeenCalled()
  })

  it('keeps processing when tagging fails', async () => {
    tagShopfloContact.mockRejectedValue(new Error('db down'))
    const result = await processShopfloWebhookPayload(makeSupabase(), {
      event_name: 'login_completed',
      phone: '+919000000000',
    })
    expect(result).toMatchObject({ ok: true, contactId: 'contact-1' })
    expect(tagShopfloContact).toHaveBeenCalled()
  })

  it('upserts contact for identity event with phone and no invent opt-in', async () => {
    const supabase = makeSupabase()
    const result = await processShopfloWebhookPayload(supabase, {
      event_name: 'product_page_viewed',
      phone: '+919820368269',
      data: {
        email: 'x@g.com',
        user_data: { firstName: 'Sam', phone: '+919820368269' },
      },
    })
    expect(result.ok).toBe(true)
    expect(result.skipped).toBeFalsy()
    expect(result.contactId).toBe('contact-1')
    expect(matchOrCreateShopifyContact).toHaveBeenCalledWith(
      supabase,
      'acc-1',
      'user-1',
      expect.objectContaining({
        phone: '+919820368269',
        marketing_opt_in: false,
      }),
    )
    expect(createOrUpdateShopifyDeal).not.toHaveBeenCalled()
    expect(tagShopfloContact).toHaveBeenCalledWith(
      supabase,
      'acc-1',
      'user-1',
      'contact-1',
    )
  })

  it('passes marketing_opt_in true when consent is true', async () => {
    const supabase = makeSupabase()
    await processShopfloWebhookPayload(supabase, {
      event_name: 'checkout_clicked',
      phone: '+919820368269',
      customer: { marketing_consent: true, phone: '+919820368269' },
    })
    expect(matchOrCreateShopifyContact).toHaveBeenCalledWith(
      supabase,
      'acc-1',
      'user-1',
      expect.objectContaining({ marketing_opt_in: true }),
    )
  })

  it('upserts open checkout and starts recovery on checkout_abandoned', async () => {
    const supabase = makeSupabase()
    const result = await processShopfloWebhookPayload(supabase, {
      event_name: 'checkout_abandoned',
      checkout_id: 'chk-1',
      phone: '+919820368269',
      email: 'a@b.com',
      total_price: 100,
      currency: 'INR',
      line_items: [
        { id: '1', product_id: '2', quantity: 1, title: 'Pickle', price: '100' },
      ],
      created_at: '2026-05-27T10:01:19.419291Z',
      customer: { first_name: 'Ada', marketing_consent: true },
    })

    expect(result).toMatchObject({
      ok: true,
      contactId: 'contact-1',
      checkoutId: 'shopflo:chk-1',
    })
    expect(createOrUpdateShopifyDeal).toHaveBeenCalled()
    expect(initializeCheckoutRecoverySequence).toHaveBeenCalledWith(
      supabase,
      'acc-1',
      'contact-1',
      'shopflo:chk-1',
      expect.any(String),
    )
    expect(supabase.from).toHaveBeenCalledWith('shopify_checkouts')
  })

  it('reads Shop Pass userData consent and starts browse recovery', async () => {
    const inserts: Record<string, unknown>[] = []
    const supabase = {
      from: vi.fn((table: string) => {
        const api: Record<string, unknown> = {}
        const self = () => api
        for (const m of ['select', 'eq', 'neq', 'gte', 'in', 'order', 'update', 'limit']) {
          api[m] = vi.fn(self)
        }
        api.insert = vi.fn((row: Record<string, unknown>) => {
          inserts.push({ table, ...row })
          return api
        })
        api.upsert = vi.fn(self)
        api.maybeSingle = vi.fn(async () => {
          if (table === 'shopify_automation_sequences') {
            return { data: { id: 'seq-browse', is_active: true, trigger_type: 'browse_abandoned' } }
          }
          if (table === 'shopify_automation_sequence_steps') {
            return {
              data: {
                id: 'step-1',
                delay_minutes_from_previous_step: 90,
                meta_approval_status: 'approved',
                is_active: true,
              },
            }
          }
          return { data: null }
        })
        api.then = (resolve: (v: unknown) => unknown) =>
          Promise.resolve({ data: null, error: null }).then(resolve)
        return api
      }),
    } as unknown as import('@supabase/supabase-js').SupabaseClient

    matchOrCreateShopifyContact.mockResolvedValue({
      id: 'contact-1',
      name: 'Ada',
      phone: '919000000000',
      marketing_opt_in: true,
    })

    const result = await processShopfloWebhookPayload(supabase, {
      eventName: 'product_page_viewed',
      eventPayload: {
        userData: {
          phone: '+919820368269',
          email: 'ada@example.com',
          firstName: 'Ada',
          marketingConsent: true,
        },
        uiData: {
          productName: 'Katka Keri Pickle',
          productPrice: '699.00',
          productUrl: 'https://divyaprabhafoods.com/products/katka-keri',
        },
      },
    })

    expect(result.ok).toBe(true)
    expect(matchOrCreateShopifyContact).toHaveBeenCalledWith(
      supabase,
      'acc-1',
      'user-1',
      expect.objectContaining({ marketing_opt_in: true }),
    )
    expect(inserts.some((row) => row.table === 'shopify_recovery_tracking')).toBe(true)
    const tracking = inserts.find((row) => row.table === 'shopify_recovery_tracking')
    expect(tracking?.metadata).toMatchObject({
      product_title: 'Katka Keri Pickle',
      source: 'shopflo',
    })
  })

  it('starts cart recovery from nested checkout_initiated items', async () => {
    const supabase = makeSupabase()
    const result = await processShopfloWebhookPayload(supabase, {
      eventName: 'checkout_initiated',
      eventPayload: {
        checkoutId: 'chk-init',
        userData: { phone: '+919820368269', marketingConsent: true },
        payment: { total_price: 449 },
        checkout: {
          checkoutId: 'chk-init',
          line_items: [{ title: 'Chhundo', quantity: 1, price: 399, product_id: '9' }],
        },
      },
    })
    expect(result.checkoutId).toBe('shopflo:chk-init')
    expect(initializeCheckoutRecoverySequence).toHaveBeenCalled()
  })
})
