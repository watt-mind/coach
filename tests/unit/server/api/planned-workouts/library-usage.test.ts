import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', vi.fn())
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('getValidatedRouterParams', async () => ({ id: 'athlete-1' }))

const h = vi.hoisted(() => ({ create: vi.fn(), executeRaw: vi.fn() }))

vi.mock('../../../../../server/utils/db', () => ({ prisma: { $executeRaw: h.executeRaw } }))
vi.mock('../../../../../server/utils/planned-workout-service', () => ({
  assertPlannedDuration: vi.fn(),
  createPlannedWorkoutForUser: h.create
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/coaching-auth', () => ({
  requireCoachAccessToAthlete: vi.fn()
}))

const calendar = (await import('../../../../../server/api/planned-workouts/index.post'))
  .default as any
const coaching = (
  await import('../../../../../server/api/coaching/athletes/[id]/planned-workouts/index.post')
).default as any

/** The template id, count and allowed library owners of each update. */
const counted = () =>
  h.executeRaw.mock.calls.map(([, count, , id, ...owners]) => ({ id, count, owners }))

describe.each([
  ['own calendar', calendar],
  ['coaching calendar', coaching]
])('use of a library session on the %s', (_name, handler) => {
  const body = { date: '2027-01-04', title: 'Ride', libraryTemplateId: 'template-1' }

  beforeEach(() => {
    vi.resetAllMocks()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    h.create.mockResolvedValue({ success: true, workout: { id: 'workout-1' } })
  })

  it('is counted once, for a session of the user', async () => {
    await handler({ body, context: {} })
    expect(counted()).toEqual([{ id: 'template-1', count: 1, owners: ['user-1', 'user-1'] }])
  })

  it('is counted for a session of the coach who acts as the athlete', async () => {
    const session = { user: { id: 'user-1', originalUserId: 'coach-1' } }
    await handler({ body, context: { session } })
    expect(counted()[0]!.owners).toEqual(['user-1', 'coach-1'])
  })

  it('is not counted when the workout is not created, or not from the library', async () => {
    await handler({ body: { ...body, libraryTemplateId: undefined }, context: {} })
    h.create.mockRejectedValue(new Error('database busy'))
    await expect(handler({ body, context: {} })).rejects.toThrow()
    expect(h.executeRaw).not.toHaveBeenCalled()
  })

  it('is not counted again for a repeated request (CW-1508)', async () => {
    h.create.mockResolvedValue({ success: true, workout: { id: 'workout-1' }, repeated: true })
    await handler({ body, context: {} })
    expect(h.executeRaw).not.toHaveBeenCalled()
  })

  it('keeps the created workout when counting fails', async () => {
    h.executeRaw.mockRejectedValue(new Error('database busy'))
    await expect(handler({ body, context: {} })).resolves.toMatchObject({ success: true })
  })
})
