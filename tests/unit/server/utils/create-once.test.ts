import { describe, expect, it, vi } from 'vitest'

vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))

const { createOnce } = await import('../../../../server/utils/create-once')

const id = '11111111-2222-4333-8444-555555555555'

function store() {
  const records = new Map<string, { id: string; userId: string }>()
  return {
    records,
    find: async (key: string) => records.get(key) ?? null,
    create: async (key: string | undefined) => {
      const record = { id: key ?? `made-${records.size}`, userId: 'me' }
      if (records.has(record.id)) throw Object.assign(new Error('unique'), { code: 'P2002' })
      records.set(record.id, record)
      return record
    }
  }
}

describe('createOnce (CW-1525)', () => {
  it('answers a repeated request with the saved record', async () => {
    const { records, find, create } = store()
    const first = await createOnce(id, 'me', find, create)
    expect(await createOnce(id, 'me', find, create)).toBe(first)
    expect(records.size).toBe(1)
  })

  it('takes over what the first request saved in the meantime', async () => {
    const { find, create } = store()
    const first = await create(id)
    const late = vi.fn(find).mockResolvedValueOnce(null)
    expect(await createOnce(id, 'me', late, create)).toBe(first)
  })

  it("never hands out another owner's record, nor takes a made-up id", async () => {
    const { find, create } = store()
    await create(id)
    await expect(createOnce(id, 'other', find, create)).rejects.toMatchObject({ statusCode: 409 })
    await expect(createOnce('nope', 'me', find, create)).rejects.toMatchObject({ statusCode: 400 })
  })

  it('creates anew without an id', async () => {
    const { records, find, create } = store()
    await createOnce(undefined, 'me', find, create)
    await createOnce(null, 'me', find, create)
    expect(records.size).toBe(2)
  })
})
