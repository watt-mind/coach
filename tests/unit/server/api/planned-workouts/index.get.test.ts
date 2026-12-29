import { afterEach, expect, it, vi } from 'vitest'

const list = vi.hoisted(() => vi.fn().mockResolvedValue([]))

vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('defineRouteMeta', () => {})
const query = vi.hoisted(() => ({ value: {} as Record<string, string> }))
vi.stubGlobal('getQuery', () => query.value)

vi.mock('../../../../../server/utils/auth-guard', () => ({ requireAuth: vi.fn() }))
vi.mock('../../../../../server/utils/coaching', () => ({
  getEffectiveUserId: vi.fn().mockResolvedValue('user-1')
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn().mockResolvedValue({ timezone: 'America/Los_Angeles' }) }
  }
}))
vi.mock('../../../../../server/utils/repositories/plannedWorkoutRepository', () => ({
  plannedWorkoutRepository: { list }
}))

afterEach(() => {
  vi.useRealTimers()
})

it('starts the default range at the athlete local day, so today is included', async () => {
  vi.useFakeTimers({ now: new Date('2026-06-11T03:00:00Z') }) // 10 June, 20:00 local
  const handler: any = (await import('../../../../../server/api/planned-workouts/index.get'))
    .default
  await handler({})

  expect(list).toHaveBeenCalledWith(
    'user-1',
    expect.objectContaining({ startDate: new Date('2026-06-10T00:00:00Z') })
  )
})

it.each([
  [{}, true],
  [{ withoutStructure: 'true' }, false]
])('selects the steps and settings snapshots for %o: %s', async (sent, selected) => {
  query.value = sent
  const handler: any = (await import('../../../../../server/api/planned-workouts/index.get'))
    .default
  await handler({})

  expect(list.mock.lastCall![1].select).toMatchObject({
    title: true,
    structuredWorkout: selected,
    lastGenerationSettingsSnapshot: selected,
    createdFromSettingsSnapshot: selected
  })
})

it('distinguishes manual completion from a recording on another day', async () => {
  list.mockResolvedValueOnce([
    { id: 'a', category: 'Note', completedWorkouts: [] },
    { id: 'b', completedWorkouts: [{ id: 'w' }] }
  ])
  const handler: any = (await import('../../../../../server/api/planned-workouts/index.get'))
    .default
  expect(await handler({})).toEqual([
    { id: 'a', category: 'Note', isNote: true, isDoneElsewhere: false },
    { id: 'b', isNote: false, isDoneElsewhere: true }
  ])
})
