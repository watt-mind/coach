import { beforeEach, describe, expect, it, vi } from 'vitest'

import { redactOrphanedLlmUsage } from '../../../cli/llm/redact-orphaned'

type Row = Record<string, any>
let rows: Row[]

const matches = (row: Row, where: Row): boolean =>
  Object.entries(where).every(([key, value]) => {
    if (key === 'OR') return value.some((item: Row) => matches(row, item))
    if (value?.in) return value.in.includes(row[key])
    if (value && 'not' in value) return (row[key] ?? null) !== value.not
    return (row[key] ?? null) === value
  })
const llmUsage = {
  count: vi.fn(async ({ where }: Row) => rows.filter((row) => matches(row, where)).length),
  findMany: vi.fn(async ({ where, take }: Row) =>
    rows
      .filter((row) => matches(row, where))
      .slice(0, take)
      .map(({ id }) => ({ id }))
  ),
  updateMany: vi.fn(async ({ where, data }: Row) => {
    const found = rows.filter((row) => matches(row, where))
    found.forEach((row) => Object.assign(row, data))
    return { count: found.length }
  })
}
const run = (options = {}) => redactOrphanedLlmUsage({ llmUsage } as any, options)

describe('llm redact-orphaned', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    rows = [
      { id: 'owned', userId: 'user-1', promptFull: 'private' },
      { id: 'clean', userId: null, totalTokens: 5 },
      ...Array.from({ length: 1201 }, (_, i) => ({
        id: `orphan-${i}`,
        userId: null,
        [i % 2 ? 'promptFull' : 'errorMessage']: 'private',
        totalTokens: 10
      }))
    ]
  })

  it('only counts by default', async () => {
    const before = structuredClone(rows)
    await expect(run()).resolves.toEqual({ found: 1201, redacted: 0 })
    expect(rows).toEqual(before)
    expect(llmUsage.updateMany).not.toHaveBeenCalled()
  })

  it('clears rows without a user in batches and can run again', async () => {
    await expect(run({ apply: true })).resolves.toEqual({ found: 1201, redacted: 1201 })
    expect(llmUsage.updateMany).toHaveBeenCalledTimes(3)
    expect(rows[0]).toEqual({ id: 'owned', userId: 'user-1', promptFull: 'private' })
    expect(rows[1]).toEqual({ id: 'clean', userId: null, totalTokens: 5 })
    expect(rows.at(-1)).toMatchObject({ promptFull: null, errorMessage: null, totalTokens: 10 })
    await expect(run({ apply: true })).resolves.toEqual({ found: 0, redacted: 0 })
  })
})
