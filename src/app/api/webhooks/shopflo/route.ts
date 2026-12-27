import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { verifyShopfloWebhookSecret } from '@/lib/shopflo/verify'
import { processShopfloWebhookPayload } from '@/lib/shopflo/process-event'

/**
 * Shop Pass / Shopflo → CRM ingest.
 *
 * Configure in Shopflo dashboard:
 *   URL: https://whatsapp.arhamtechnology.com/api/webhooks/shopflo
 *   Secret: SHOPFLO_WEBHOOK_SECRET (header X-ShopPass-Secret / Bearer / x-api-key)
 *
 * Rule: events with a mobile number upsert Contacts. Product / collection /
 * store views start browse recovery. Cart and checkout events start cart
 * recovery. order_completed marks matching checkouts recovered.
 */
export async function POST(request: Request) {
  if (!verifyShopfloWebhookSecret(request)) {
    console.warn('[shopflo-webhook] rejected invalid or missing secret')
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const rawBody = await request.text()
  let payload: unknown
  try {
    payload = JSON.parse(rawBody || '{}')
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const shopDomainHeader =
    request.headers.get('x-shopflo-shop-domain') ||
    request.headers.get('x-shopify-shop-domain')

  const supabase = supabaseAdmin()

  try {
    const result = await processShopfloWebhookPayload(supabase, payload, {
      shopDomainHeader,
    })
    return NextResponse.json(result)
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal server error'
    console.error('[shopflo-webhook] error:', message)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
