import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createError, defineEventHandler, getRouterParam, type H3Event } from 'h3'
import { prisma } from '../../server/utils/db'
import { lockUser } from '../../server/utils/user-lock'

vi.mock('#auth', () => ({ getServerSession: async () => ({ user: { id: 'delete-parallel' } }) }))
vi.mock('../../server/utils/task-dispatcher', () => ({
  dispatchTask: vi.fn(async () => ({ id: 'job' }))
}))
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('defineEventHandler', defineEventHandler)
vi.stubGlobal('getRouterParam', getRouterParam)
vi.stubGlobal('createError', createError)
const userId = 'delete-parallel'
const id = userId
const date = new Date('2026-03-01')
const event = () =>
  ({
    method: 'DELETE',
    context: { params: { id } },
    node: { req: { headers: {} } }
  }) as unknown as H3Event
beforeEach(async () => {
  await prisma.user.create({
    data: { id: userId, email: userId + '@example.test', nutritionTrackingEnabled: false }
  })
})
afterEach(async () => {
  await prisma.user.deleteMany({ where: { id: userId } })
})

async function wait(count: number) {
  await vi.waitFor(
    async () => {
      const writers = await prisma.$queryRaw<
        unknown[]
      >`SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'`
      expect(writers).toHaveLength(count)
    },
    { timeout: 3000 }
  )
}

vi.mock('../../server/utils/strava', async (original) => ({
  ...(await original<object>()),
  checkStravaActivity: async () => 'missing'
}))
const { processStravaWebhookEvent } = await import('../../server/utils/services/stravaService')
const { IntervalsService } = await import('../../server/utils/services/intervalsService')
const remove = (await import('../../server/api/workouts/[id].delete')).default
it.each(['manual', 'strava', 'intervals'])(
  'deletes a workout while a second deletion from %s waits',
  async (source) => {
    await prisma.workout.create({
      data: {
        id,
        userId,
        title: 'Ride',
        type: 'Ride',
        date,
        externalId: '123',
        source,
        durationSec: 100
      }
    })
    if (source === 'strava')
      await prisma.integration.create({ data: { userId, provider: 'strava', accessToken: 'test' } })
    const again = () =>
      source === 'strava'
        ? processStravaWebhookEvent(userId, 'activity', {
            object_type: 'activity',
            aspect_type: 'delete',
            object_id: 123
          })
        : source === 'intervals'
          ? IntervalsService.deleteActivity(userId, '123')
          : remove(event())
    let first!: ReturnType<typeof remove>
    let second!: Promise<void>
    await prisma.$transaction(async (tx) => {
      await lockUser(tx, userId)
      first = remove(event())
      await wait(1)
      const response = expect(again())
      second =
        source === 'manual'
          ? response.rejects.toMatchObject({ statusCode: 404 })
          : source === 'strava'
            ? response.resolves.toMatchObject({ handled: true })
            : response.resolves.toBeUndefined()
      await wait(2)
    })
    await expect(first).resolves.toEqual({ success: true })
    await second
    expect(await prisma.workout.count({ where: { userId } })).toBe(0)
  }
)
