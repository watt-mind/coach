import { beforeEach, expect, it, vi } from 'vitest'

const scope = vi.hoisted(() => {
  const refuse = () => vi.fn(async (..._args: unknown[]) => Promise.reject(new Error('stop here')))
  return {
    assertAnalyticsScopeAccess: refuse(),
    resolveAnalyticsScopeUserIds: refuse(),
    resolveAccessibleWorkoutIds: refuse(),
    assertSingleWorkoutAccess: refuse(),
    assertWorkoutComparisonAccess: refuse(),
    getAccessibleWorkout: refuse()
  }
})
const body = vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('defineRouteMeta', () => {})
  vi.stubGlobal('readBody', async () => body.value)
  vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
  return { value: {} as any }
})

const session = { user: { id: 'athlete', isCoaching: true } }
vi.mock('#auth', () => ({ getServerSession: vi.fn(async () => session) }))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn(async () => session)
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'athlete' }))
}))
vi.mock('../../../../../server/utils/analyticsScope', () => scope)

vi.mock('h3', async (original) => ({
  ...(await original<object>()),
  readBody: async () => body.value
}))

const compared = (mode: string) => ({
  workoutIds: ['w1', 'w2'],
  comparison: { type: 'workouts', mode, workoutIds: ['w1', 'w2'] },
  metrics: [{ field: 'tss' }]
})
const single = (mode: string) => ({
  workoutId: 'w1',
  analysis: { type: 'single_workout', mode, workoutId: 'w1' }
})

const ROOT = '../../../../../server/api/analytics'
const handlers = import.meta.glob('../../../../../server/api/analytics/**/*.post.ts')

beforeEach(() => vi.clearAllMocks())

// A coach who acts as an athlete must not reach the people this athlete coaches.
it.each([
  ['workout-comparison/workouts.post', compared('summary')],
  ['workout-comparison/intervals.post', compared('interval')],
  ['workout-comparison/streams.post', compared('stream')],
  ['workout-explorer/workout.post', single('summary')],
  ['workout-explorer/summary.post', single('summary')],
  ['workout-explorer/intervals.post', single('interval')],
  ['workout-explorer/streams.post', single('stream')],
  ['workout-explorer/density.post', single('density')],
  [
    'query.post',
    {
      source: 'workouts',
      scope: { target: 'athlete', targetId: 'other' },
      timeRange: { startDate: '2026-01-01', endDate: '2026-02-01' },
      grouping: 'weekly',
      metrics: [{ field: 'tss', aggregation: 'sum' }]
    }
  ],
  ['presets/[preset].post', { scope: { target: 'athlete', targetId: 'other' } }]
])('%s asks for the data as that athlete only', async (path, value) => {
  body.value = value
  const load = handlers[`${ROOT}/${path}.ts`]!
  const { default: handler } = (await load()) as any
  await expect(handler({ context: { session, params: { preset: 'compliance' } } })).rejects.toThrow(
    'stop here'
  )

  const calls = Object.values(scope).flatMap((fn) => fn.mock.calls)
  expect(calls).toHaveLength(1)
  expect(calls[0]).toContainEqual({ id: 'athlete', ownDataOnly: true })
})
