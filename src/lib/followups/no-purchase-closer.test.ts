import { describe, expect, it } from 'vitest'
import { nextCloserTemplate } from './no-purchase-closer'

const now = new Date('2027-01-01T12:00:00.000Z')

describe('no-purchase closer', () => {
  it('sends the offer first, then the combo a day later', () => {
    expect(nextCloserTemplate({ offerSentAt: null, comboSentAt: null, now })).toBe('offer')
    expect(
      nextCloserTemplate({
        offerSentAt: '2027-01-01T10:00:00.000Z',
        comboSentAt: null,
        now,
      }),
    ).toBe(null)
    expect(
      nextCloserTemplate({
        offerSentAt: '2026-12-31T11:00:00.000Z',
        comboSentAt: null,
        now,
      }),
    ).toBe('combo')
    expect(
      nextCloserTemplate({
        offerSentAt: '2026-12-31T11:00:00.000Z',
        comboSentAt: '2027-01-01T11:30:00.000Z',
        now,
      }),
    ).toBe(null)
  })
})
