import { describe, expect, it } from 'vitest'
import {
  orderCoversCheckout,
  orderPaidThisCheckout,
  siblingAlreadyRecovered,
  shouldStopBrowseDrip,
  shouldStopCartDrip,
} from './recovery-conversion'

describe('orderCoversCheckout', () => {
  const gundaKeri = { variant_id: 48331213177046, product_id: 9374510907606 }
  const gorKeri = { variant_id: 48331213537494, product_id: 9374511202518 }
  const katkaKeri = { variant_id: 111, product_id: 222 }

  it('matches a MagicCheckout order to the cart with the same items (order DP/26/1017)', () => {
    expect(orderCoversCheckout([gundaKeri, gorKeri], [gundaKeri, gorKeri])).toBe(true)
  })

  it('matches when the order has any product from the cart', () => {
    expect(orderCoversCheckout([gorKeri], [gundaKeri, gorKeri])).toBe(true)
  })

  it('leaves a different cart alone', () => {
    expect(orderCoversCheckout([katkaKeri], [gundaKeri, gorKeri])).toBe(false)
  })

  it('compares variant ids as strings and falls back to products', () => {
    expect(orderCoversCheckout([{ variant_id: '111' }], [{ variant_id: 111 }])).toBe(true)
    expect(orderCoversCheckout([{ product_id: 222 }], [{ product_id: '222' }])).toBe(true)
  })

  it('is false when either side has no items', () => {
    expect(orderCoversCheckout([], [gorKeri])).toBe(false)
    expect(orderCoversCheckout(null, [gorKeri])).toBe(false)
    expect(orderCoversCheckout([gorKeri], undefined)).toBe(false)
  })
})

describe('shouldStopCartDrip', () => {
  it('stops only when the linked checkout is recovered', () => {
    expect(shouldStopCartDrip('recovered')).toBe(true)
    expect(shouldStopCartDrip('open')).toBe(false)
    expect(shouldStopCartDrip(null)).toBe(false)
  })
})

describe('siblingAlreadyRecovered', () => {
  const url =
    'https://divyaprabhafoods.com/75209048278/checkouts/ac/hWNHx7D0JW1R2FOrrkHnWbtk/recover?key=abc'

  it('stops a second row of a cart that was already paid (order DP/26/1017)', () => {
    expect(
      siblingAlreadyRecovered(
        {
          id: 'numeric',
          cart_token: 'hWNHx7D0JW1R2FOrrkHnWbtk',
          abandoned_checkout_url: url,
          status: 'open',
        },
        [
          {
            id: 'token-row',
            cart_token: 'hWNHx7D0JW1R2FOrrkHnWbtk',
            abandoned_checkout_url: url,
            status: 'recovered',
          },
        ],
      ),
    ).toBe(true)
  })

  it('leaves a different cart token alone', () => {
    expect(
      siblingAlreadyRecovered(
        { id: 'new', cart_token: 'other-cart', status: 'open' },
        [{ id: 'old', cart_token: 'hWNHx7D0JW1R2FOrrkHnWbtk', status: 'recovered' }],
      ),
    ).toBe(false)
  })
})

describe('orderPaidThisCheckout', () => {
  const gundaKeri = { variant_id: 48331213177046, product_id: 9374510907606 }
  const started = '2026-10-14T07:56:06.000Z'
  const paid = '2026-10-14T08:00:23.000Z'

  it('matches the order placed just after this checkout started', () => {
    expect(
      orderPaidThisCheckout(
        [{ line_items: [gundaKeri], created_at: paid }],
        [gundaKeri],
        started,
      ),
    ).toBe(true)
  })

  it('does not treat an older order of the same pickle as this cart', () => {
    expect(
      orderPaidThisCheckout(
        [{ line_items: [gundaKeri], created_at: '2026-09-01T08:00:00.000Z' }],
        [gundaKeri],
        started,
      ),
    ).toBe(false)
  })
})

describe('shouldStopBrowseDrip', () => {
  it('stops on later cart or order for that contact', () => {
    expect(
      shouldStopBrowseDrip({
        addedToCartAfterStart: false,
        orderedAfterStart: false,
      }),
    ).toBe(false)
    expect(
      shouldStopBrowseDrip({
        addedToCartAfterStart: true,
        orderedAfterStart: false,
      }),
    ).toBe(true)
    expect(
      shouldStopBrowseDrip({
        addedToCartAfterStart: false,
        orderedAfterStart: true,
      }),
    ).toBe(true)
  })
})
