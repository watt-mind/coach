import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('defineRouteMeta', () => {})
  vi.stubGlobal('readBody', async (event: any) => event.body)
  vi.stubGlobal('getRouterParam', (event: any, name: string) => event.context.params[name])
  vi.stubGlobal('getValidatedRouterParams', async (event: any) => event.context.params)
  vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
  return {
    create: vi.fn(async () => 'created'),
    update: vi.fn(async () => 'updated'),
    stored: vi.fn(async (): Promise<any> => null)
  }
})

vi.mock('../../../../../server/utils/db', () => ({
  prisma: { plannedWorkout: { findFirst: h.stored } }
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/coaching-auth', () => ({
  requireCoachAccessToAthlete: vi.fn()
}))
vi.mock('../../../../../server/utils/planned-workout-service', async (original) => ({
  ...(await original<typeof import('../../../../../server/utils/planned-workout-service')>()),
  createPlannedWorkoutForUser: h.create,
  updatePlannedWorkoutForUser: h.update
}))

const routes: [string, () => Promise<any>, any][] = [
  ['POST', () => import('../../../../../server/api/planned-workouts/index.post'), h.create],
  ['PATCH', () => import('../../../../../server/api/planned-workouts/[id].patch'), h.update],
  [
    'coach POST',
    () => import('../../../../../server/api/coaching/athletes/[id]/planned-workouts/index.post'),
    h.create
  ],
  [
    'coach PATCH',
    () =>
      import('../../../../../server/api/coaching/athletes/[id]/planned-workouts/[workoutId].patch'),
    h.update
  ]
]

describe.each(routes)('planned workout duration on %s', (_name, load, save) => {
  const send = async (body?: object) =>
    ((await load()).default as any)({ context: { params: { id: 'w1', workoutId: 'w1' } }, body })

  beforeEach(() => save.mockClear())

  it.each([
    { durationSec: 86401 },
    { durationSec: -1 },
    { durationSec: '3600' },
    { duration_minutes: 1441 },
    { tss: -10 },
    { tss: 99999 },
    { tss: 'much' }
  ])('refuses %o', async (body) => {
    await expect(send(body)).rejects.toMatchObject({ statusCode: 400 })
    expect(save).not.toHaveBeenCalled()
  })

  it('answers a request without a body (CW-1619)', async () => {
    const answer = send(undefined)
    if (save === h.create) {
      await answer
      expect(save).toHaveBeenCalledWith(expect.anything(), {})
    } else {
      await expect(answer).rejects.toMatchObject({ statusCode: 400 })
      expect(save).not.toHaveBeenCalled()
    }
  })

  it.each([
    {},
    { durationSec: null },
    { durationSec: 0 },
    { durationSec: 86400 },
    { duration_minutes: 1440 },
    { tss: 5000 }
  ])('accepts %o', async (body) => {
    await send(body)
    expect(save).toHaveBeenCalledOnce()
  })
})

it.each([routes[1]!, routes[3]!])('%s takes odd stored values back', async (_name, load, save) => {
  h.stored.mockResolvedValue({ tss: 5500, durationSec: 90000 })
  save.mockClear()
  const { default: handler } = await load()
  const send = (body: object) =>
    (handler as any)({ context: { params: { id: 'w1', workoutId: 'w1' } }, body })

  await send({ title: 'Race', tss: 5500, durationSec: 90000 })
  expect(save).toHaveBeenCalledOnce()
  await expect(send({ tss: 5600 })).rejects.toMatchObject({ statusCode: 400 })
  await expect(send({ durationSec: 90001 })).rejects.toMatchObject({ statusCode: 400 })
})

describe.each(routes.filter(([name]) => name.endsWith('PATCH')))(
  'planned workout date on %s',
  (_name, load, save) => {
    const send = async (body: object) =>
      ((await load()).default as any)({ context: { params: { id: 'w1', workoutId: 'w1' } }, body })

    beforeEach(() => save.mockClear())

    it.each([{ date: '' }, { date: null }])('refuses an emptied date in %j', async (body) => {
      await expect(send({ ...body, startTime: '09:00' })).rejects.toMatchObject({ statusCode: 400 })
      expect(save).not.toHaveBeenCalled()
    })

    it('keeps the date when none is sent', async () => {
      await send({ startTime: '09:00' })
      expect(save).toHaveBeenCalled()
    })
  }
)
