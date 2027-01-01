/**
 * Dec 2025 creatives for WhatsApp IMAGE headers.
 * Served from /public/whatsapp-headers after deploy.
 */

export function whatsappHeaderPublicOrigin(): string {
  return (
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.NEXT_PUBLIC_SITE_URL ||
    'https://whatsapp.arhamtechnology.com'
  ).replace(/\/$/, '')
}

function headerUrl(file: string): string {
  return `${whatsappHeaderPublicOrigin()}/whatsapp-headers/${file}`
}

/** Marketing / festival / generic fallback — Saurashtra map + her portraits. */
export function marketingHeroHeaderUrl(): string {
  return headerUrl('marketing-hero.jpg')
}

/** 3 Bestsellers combo header for the no-purchase combo message. */
export function comboOfferHeaderUrl(): string {
  return headerUrl('bestseller-combo.jpg')
}

interface ProductCreative {
  file: string
  /** Shopify product handles. */
  handles: string[]
  /** Match against line-item title / name (first hit wins — keep specific first). */
  match: RegExp[]
}

/**
 * City creatives ↔ DivyaPrabha catalog products.
 * Order matters: Gor/Gunda/Katka/Methi/Chhundo/Sweet before generic mango.
 */
const PRODUCT_CREATIVES: ProductCreative[] = [
  {
    file: 'junagadh-gor-keri.jpg',
    handles: ['gor-keri-pickle-jaggery-mango-achar-gujarati'],
    match: [/gor[\s_-]*keri/i, /jaggery\s*mango/i],
  },
  {
    file: 'jamnagar-gunda-keri.jpg',
    handles: ['gunda-keri-pickle-lasode-ka-achar-gujarati'],
    match: [/gunda[\s_-]*keri/i, /lasode/i],
  },
  {
    file: 'bhavnagar-katka-keri.jpg',
    handles: ['katka-keri-pickle-homemade-gujarati-mango-achar'],
    match: [/katka[\s_-]*keri/i],
  },
  {
    file: 'porbandar-chana-keri-methi.jpg',
    handles: ['chana-keri-methi-pickle-gujarati-methia-achar'],
    match: [/chana[\s_-]*keri/i, /methia[\s_-]*keri/i, /methi\s*achar/i],
  },
  {
    file: 'morbi-chhundo.jpg',
    handles: ['chhundo-pickle-sweet-shredded-mango-achar-gujarati'],
    match: [/chhundo/i],
  },
  {
    file: 'veraval-sweet-mango.jpg',
    handles: ['sweet-mango-pickle-meethi-keri-achar-homemade'],
    match: [/meethi[\s_-]*keri/i, /sweet\s*mango/i],
  },
  {
    file: 'rajkot-special-mango.jpg',
    handles: ['mango-pickle-traditional-keri-achar-gujarati'],
    match: [/homemade\s*mango/i, /aam\s*ka\s*achar/i, /special\s*mango/i, /traditional\s*keri/i],
  },
]

/** Absolute JPEG URL for a product title, handle, or free-text haystack. */
export function creativeHeaderUrlForText(text?: string | null): string | null {
  if (!text?.trim()) return null
  const hay = text.trim().toLowerCase()
  for (const creative of PRODUCT_CREATIVES) {
    if (creative.handles.some((handle) => hay.includes(handle))) {
      return headerUrl(creative.file)
    }
    if (creative.match.some((re) => re.test(hay))) {
      return headerUrl(creative.file)
    }
  }
  return null
}

export function creativeHeaderUrlForLineItem(
  item: Record<string, unknown> | null | undefined,
): string | null {
  if (!item) return null
  const product = item.product as Record<string, unknown> | undefined
  const handle =
    (typeof item.handle === 'string' && item.handle) ||
    (typeof product?.handle === 'string' && product.handle) ||
    ''
  const title =
    (typeof item.title === 'string' && item.title) ||
    (typeof item.name === 'string' && item.name) ||
    (typeof product?.title === 'string' && product.title) ||
    ''
  return creativeHeaderUrlForText(handle) || creativeHeaderUrlForText(title)
}
