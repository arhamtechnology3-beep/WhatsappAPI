import type { SupabaseClient } from '@supabase/supabase-js'
import { isMarketingTemplateName } from '@/lib/whatsapp/marketing-hold'

/** Non-cart marketing: at most one promotional template per contact per 24h. */
export const MARKETING_COOLDOWN_MS = 24 * 60 * 60 * 1000

export function cartRecoveryExemptFromDailyCap(
  trigger: string | null | undefined,
): boolean {
  return trigger === 'cart_abandoned'
}

export function marketingCooldownUntil(
  lastSentAt: string | Date,
  now: Date = new Date(),
): string | null {
  const at = lastSentAt instanceof Date ? lastSentAt.getTime() : Date.parse(String(lastSentAt))
  if (!Number.isFinite(at)) return null
  const until = at + MARKETING_COOLDOWN_MS
  return until > now.getTime() ? new Date(until).toISOString() : null
}

/** Latest marketing template attempt for this contact (delivered or failed). */
export async function lastMarketingAttemptAt(
  db: SupabaseClient,
  contactId: string,
): Promise<string | null> {
  const { data: conv } = await db
    .from('conversations')
    .select('id')
    .eq('contact_id', contactId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (!conv?.id) return null

  const { data: msgs } = await db
    .from('messages')
    .select('created_at, template_name')
    .eq('conversation_id', conv.id)
    .eq('sender_type', 'bot')
    .not('template_name', 'is', null)
    .order('created_at', { ascending: false })
    .limit(30)

  for (const row of msgs || []) {
    if (isMarketingTemplateName(row.template_name)) return row.created_at
  }
  return null
}
