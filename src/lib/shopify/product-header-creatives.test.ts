import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  creativeHeaderUrlForLineItem,
  creativeHeaderUrlForText,
  marketingHeroHeaderUrl,
} from './product-header-creatives'

afterEach(() => vi.unstubAllEnvs())

describe('product header creatives', () => {
  it('maps each catalog pickle to its city creative', () => {
    expect(creativeHeaderUrlForText('Gor Keri | Jaggery Mango Achar')).toContain(
      'junagadh-gor-keri.jpg',
    )
    expect(creativeHeaderUrlForText('Gunda Keri | Lasode ka Achar')).toContain(
      'jamnagar-gunda-keri.jpg',
    )
    expect(creativeHeaderUrlForText('Katka Keri Pickle')).toContain('bhavnagar-katka-keri.jpg')
    expect(creativeHeaderUrlForText('Methia Keri | Chana Keri Methi Achar')).toContain(
      'porbandar-chana-keri-methi.jpg',
    )
    expect(creativeHeaderUrlForText('Chhundo | Sweet Shredded Mango Achar')).toContain(
      'morbi-chhundo.jpg',
    )
    expect(creativeHeaderUrlForText('Meethi Keri | Sweet Mango Achar')).toContain(
      'veraval-sweet-mango.jpg',
    )
    expect(creativeHeaderUrlForText('Homemade Mango Pickle | Aam ka Achar')).toContain(
      'rajkot-special-mango.jpg',
    )
  })

  it('matches Shopify handles and line items', () => {
    expect(
      creativeHeaderUrlForText('gor-keri-pickle-jaggery-mango-achar-gujarati'),
    ).toContain('junagadh-gor-keri.jpg')
    expect(
      creativeHeaderUrlForLineItem({
        title: 'Gunda Keri | Lasode ka Achar',
        image_url: 'https://cdn.shopify.com/old.webp',
      }),
    ).toContain('jamnagar-gunda-keri.jpg')
  })

  it('uses the CRM origin for the marketing hero', () => {
    expect(marketingHeroHeaderUrl()).toBe(
      'https://whatsapp.arhamtechnology.com/whatsapp-headers/marketing-hero.jpg',
    )
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://preview.example')
    expect(marketingHeroHeaderUrl()).toBe(
      'https://preview.example/whatsapp-headers/marketing-hero.jpg',
    )
  })
})
