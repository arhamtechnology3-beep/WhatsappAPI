import { describe, expect, it } from 'vitest'
import {
  isCartAbandonEvent,
  isOrderCompletedEvent,
  mapShopfloEvent,
} from './map-event'

describe('mapShopfloEvent', () => {
  it('maps checkout_abandoned with phone, cart, and token URL', () => {
    const mapped = mapShopfloEvent({
      event_name: 'checkout_abandoned',
      session_id: 'sess-1',
      checkout_id: 'chk-abc',
      token_id: 'https://checkout.shopflo.co/?tokenId=tok-xyz',
      cart_token: 'cart-1',
      email: 'a@b.com',
      phone: '+919000000000',
      created_at: '2023-06-12T06:39:22.029830Z',
      abandoned_checkout_url: '',
      note_attributes: [
        {
          name: 'shopflo_checkout_url',
          value: 'https://checkout.shopflo.co/?tokenId=tok-xyz',
        },
      ],
      customer: {
        uid: 'u1',
        first_name: 'Ada',
        last_name: 'Lovelace',
        phone: '+919000000000',
        marketing_consent: true,
      },
      line_items: [
        {
          price: '799.00',
          id: '43581879451904',
          product_id: '8135050133760',
          quantity: 1,
          title: 'Pickle A',
          sku: 'SKU1',
        },
      ],
      currency: 'INR',
      total_price: 2398,
      timestamp: 1779700813605,
    })

    expect(mapped).not.toBeNull()
    expect(mapped!.eventName).toBe('checkout_abandoned')
    expect(mapped!.phone).toBe('+919000000000')
    expect(mapped!.email).toBe('a@b.com')
    expect(mapped!.firstName).toBe('Ada')
    expect(mapped!.marketingConsent).toBe(true)
    expect(mapped!.shopifyCheckoutId).toBe('shopflo:chk-abc')
    expect(mapped!.tokenId).toBe('tok-xyz')
    expect(mapped!.abandonedCheckoutUrl).toBe(
      'https://checkout.shopflo.co/?tokenId=tok-xyz',
    )
    expect(mapped!.lineItems).toHaveLength(1)
    expect(mapped!.lineItems[0].title).toBe('Pickle A')
    expect(mapped!.totalPrice).toBe(2398)
    expect(isCartAbandonEvent(mapped!.eventName)).toBe(true)
  })

  it('maps order_completed', () => {
    const mapped = mapShopfloEvent({
      event_name: 'order_completed',
      phone: '+919820368269',
      email: 'x@gmail.com',
      checkout_id: '',
      token_id: '8fc24a27-tok',
      line_items: [
        {
          price: '749.95',
          id: '55589142888521',
          product_id: '15510899228745',
          quantity: 3,
          title: 'Snowboard',
        },
      ],
      total_price: 2628.85,
      order_id: 12121212121212,
      order_name: '#1002',
      currency: 'INR',
      customer: {
        first_name: 'Sam',
        last_name: 'Patel',
        phone: '+919820368269',
        marketing_consent: true,
      },
    })

    expect(mapped!.eventName).toBe('order_completed')
    expect(mapped!.shopifyCheckoutId).toBe('shopflo:8fc24a27-tok')
    expect(mapped!.orderId).toBe('12121212121212')
    expect(mapped!.orderName).toBe('#1002')
    expect(isOrderCompletedEvent(mapped!.eventName)).toBe(true)
  })

  it('maps store_page_view camelCase with nested userData phone', () => {
    const mapped = mapShopfloEvent({
      sessionId: 'bec8b90f',
      eventName: 'store_page_view',
      channel: 'web',
      timestamp: 1776854381425,
      eventPayload: {
        clientData: { brandUrl: 'https://divyaprabhafoods.myshopify.com' },
        uiData: { pageUrl: 'https://divyaprabhafoods.com/pages/order-status' },
        userData: {
          phone: '+919123456789',
          email: 'mymail@ymail.com',
          firstName: '',
          lastName: '',
        },
      },
    })

    expect(mapped!.eventName).toBe('store_page_view')
    expect(mapped!.phone).toBe('+919123456789')
    expect(mapped!.email).toBe('mymail@ymail.com')
    expect(mapped!.shopDomainHint).toBe('divyaprabhafoods.myshopify.com')
    expect(mapped!.shopifyCheckoutId).toBeNull()
  })

  it('maps added_to_cart_ui / product_page_viewed user_data', () => {
    const cart = mapShopfloEvent({
      event_name: 'added_to_cart_ui',
      session_id: 's1',
      source: 'shopflo',
      line_items: [
        {
          title: 'Liquid',
          quantity: 2,
          item_id: '555',
          variant_id: '555',
          product_id: '155',
          price: 74995,
        },
      ],
      user_data: {
        phone: '+919111111111',
        email: 'u@g.com',
        firstName: 'Riya',
      },
      total_price: 149990,
      currency: 'INR',
    })
    expect(cart!.phone).toBe('+919111111111')
    expect(cart!.firstName).toBe('Riya')
    expect(cart!.lineItems[0].variant_id).toBe('555')

    const pdp = mapShopfloEvent({
      event_name: 'product_page_viewed',
      phone: '+919111111111',
      data: {
        product_name: 'Liquid',
        product_price: '749.95',
        email: 'u@g.com',
        user_data: { phone: '+919111111111', firstName: 'Riya' },
      },
    })
    expect(pdp!.eventName).toBe('product_page_viewed')
    expect(pdp!.phone).toBe('+919111111111')
  })

  it('returns null phone when absent', () => {
    const mapped = mapShopfloEvent({
      event_name: 'collection_page_viewed',
      data: { page_url: 'https://shopflo.myshopify.com/collections/all' },
    })
    expect(mapped!.phone).toBeNull()
  })

  it('returns null for non-object input', () => {
    expect(mapShopfloEvent(null)).toBeNull()
    expect(mapShopfloEvent('x')).toBeNull()
  })
})
