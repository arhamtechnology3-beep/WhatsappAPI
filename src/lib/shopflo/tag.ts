import type { SupabaseClient } from '@supabase/supabase-js'

export const SHOPFLO_TAG_NAME = 'shopflo'
const SHOPFLO_TAG_COLOR = '#7c3aed'

async function findShopfloTagId(
  supabase: SupabaseClient,
  accountId: string,
): Promise<string | null> {
  const { data, error } = await supabase
    .from('tags')
    .select('id')
    .eq('account_id', accountId)
    .ilike('name', SHOPFLO_TAG_NAME)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
    .limit(1)
  if (error) throw error
  return data?.[0]?.id ?? null
}

export async function ensureShopfloTagId(
  supabase: SupabaseClient,
  accountId: string,
  userId: string,
): Promise<string> {
  const existing = await findShopfloTagId(supabase, accountId)
  if (existing) return existing

  const { data: created, error } = await supabase
    .from('tags')
    .insert({
      account_id: accountId,
      user_id: userId,
      name: SHOPFLO_TAG_NAME,
      color: SHOPFLO_TAG_COLOR,
    })
    .select('id')
    .single()
  if (error || !created?.id) throw error || new Error('Failed to create shopflo tag')

  // Concurrent webhooks can both create the tag; keep the oldest one.
  const winner = await findShopfloTagId(supabase, accountId)
  if (winner && winner !== created.id) {
    const { data: moved } = await supabase
      .from('contact_tags')
      .select('contact_id')
      .eq('tag_id', created.id)
    if (moved?.length) {
      await supabase.from('contact_tags').upsert(
        moved.map((row) => ({ contact_id: row.contact_id, tag_id: winner })),
        { onConflict: 'contact_id,tag_id', ignoreDuplicates: true },
      )
    }
    await supabase.from('tags').delete().eq('id', created.id)
    return winner
  }
  return created.id
}

/** Mark a contact as received through the ShopFlo webhook. */
export async function tagShopfloContact(
  supabase: SupabaseClient,
  accountId: string,
  userId: string,
  contactId: string,
): Promise<void> {
  const tagId = await ensureShopfloTagId(supabase, accountId, userId)
  const { error } = await supabase
    .from('contact_tags')
    .upsert(
      { contact_id: contactId, tag_id: tagId },
      { onConflict: 'contact_id,tag_id', ignoreDuplicates: true },
    )
  if (error) throw error
}
