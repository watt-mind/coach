import { it, expect, vi } from 'vitest'
const workout = vi.hoisted(() => ({ id: 'w1', title: 'Title', user: {}, structuredWorkout: {} }))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { plannedWorkout: { findUnique: async () => workout } }
}))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: 'u' } })
}))
vi.mock('../../../../../server/utils/canonical-workout-serializer', () => ({
  serializeCanonicalDownload: () => new Uint8Array()
}))
vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getForActivityType: async () => null }
}))
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getRouterParam', (_: unknown, key: string) => (key === 'id' ? workout.id : 'fit'))
const setHeader = vi.fn()
vi.stubGlobal('setResponseHeader', setHeader)
it.each([
  ['Title', 'Title.fit'],
  ['Early Ride', 'Early_Ride.fit'],
  ['朝練', '__-w1.fit']
])('keeps an ASCII fallback for %s', async (title, expected) => {
  const { default: handler } =
    await import('../../../../../server/api/workouts/planned/[id]/download/[format].get')
  workout.title = title
  await handler({} as any)
  expect(setHeader).toHaveBeenLastCalledWith(
    {},
    'Content-Disposition',
    `attachment; filename="${expected}"; filename*=UTF-8''${encodeURIComponent(title)}.fit`
  )
})
