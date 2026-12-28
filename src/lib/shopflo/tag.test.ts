import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { tagShopfloContact } from './tag'

function fakeDb(existing: string[]) {
  const tags = existing.map((id) => ({ id }))
  const inserts: unknown[] = []
  const upserts: unknown[] = []
  const from = vi.fn((table: string) => {
    const api: Record<string, unknown> = {}
    const self = () => api
    api.select = vi.fn(self)
    api.eq = vi.fn(self)
    api.ilike = vi.fn(self)
    api.order = vi.fn(self)
    api.limit = vi.fn(async () => ({ data: tags.slice(0, 1), error: null }))
    api.insert = vi.fn((row: unknown) => {
      inserts.push(row)
      tags.push({ id: 'new-tag' })
      return api
    })
    api.single = vi.fn(async () => ({ data: { id: 'new-tag' }, error: null }))
    api.upsert = vi.fn(async (row: unknown, opts: unknown) => {
      upserts.push({ table, row, opts })
      return { error: null }
    })
    return api
  })
  return { db: { from } as unknown as SupabaseClient, inserts, upserts }
}

describe('tagShopfloContact', () => {
  it('reuses the existing shopflo tag', async () => {
    const { db, inserts, upserts } = fakeDb(['tag-1'])
    await tagShopfloContact(db, 'acc-1', 'user-1', 'contact-1')
    expect(inserts).toHaveLength(0)
    expect(upserts).toEqual([
      {
        table: 'contact_tags',
        row: { contact_id: 'contact-1', tag_id: 'tag-1' },
        opts: { onConflict: 'contact_id,tag_id', ignoreDuplicates: true },
      },
    ])
  })

  it('creates the shopflo tag when missing', async () => {
    const { db, inserts, upserts } = fakeDb([])
    await tagShopfloContact(db, 'acc-1', 'user-1', 'contact-1')
    expect(inserts).toEqual([
      expect.objectContaining({ account_id: 'acc-1', user_id: 'user-1', name: 'shopflo' }),
    ])
    expect(upserts[0]).toMatchObject({ row: { contact_id: 'contact-1', tag_id: 'new-tag' } })
  })
})
