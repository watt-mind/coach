import { expect, it, vi } from 'vitest'
vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('getRouterParam', () => 'r')
vi.mock('../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'owner' })
}))

const before = new Date('2026-11-01T00:00:00Z')
const after = new Date('2026-11-03T00:00:00Z')
const recordsChanged = async (workout: object) => {
  vi.stubGlobal('prisma', {
    report: {
      findFirst: async () => ({
        id: 'r',
        updatedAt: new Date('2026-11-02T00:00:00Z'),
        workouts: [{ workout: { source: 'intervals', manuallyEditedFields: [], ...workout } }]
      })
    },
    llmUsage: { findFirst: async () => null }
  })
  const { default: handler } = await import('../../../../server/api/reports/[id].get')
  return (await (handler as any)({})).recordsChanged
}

it('notes corrections, manual edits and merges made after the report', async () => {
  expect(await recordsChanged({ updatedAt: after, manuallyEditedFields: ['durationSec'] })).toBe(
    true
  )
  expect(await recordsChanged({ updatedAt: after, source: 'manual' })).toBe(true)
  expect(await recordsChanged({ updatedAt: before, isDuplicate: true })).toBe(true)
})

it('stays quiet about older edits and about records a sync only touched', async () => {
  expect(await recordsChanged({ updatedAt: before, source: 'manual' })).toBe(false)
  expect(await recordsChanged({ updatedAt: after })).toBe(false)
  expect(
    await recordsChanged({ updatedAt: after, manuallyEditedFields: ['plannedWorkoutId'] })
  ).toBe(false)
})
