import { beforeEach, expect, it, vi } from 'vitest'
import fixDates from '../../../cli/nutrition/fix-dates'
import debug from '../../../cli/nutrition/debug-metabolic'
import metabolic from '../../../cli/nutrition/metabolic'

const db = vi.hoisted(() => ({
  list: vi.fn(),
  source: vi.fn(),
  target: vi.fn(),
  update: vi.fn(),
  create: vi.fn(),
  reset: vi.fn(),
  repair: vi.fn(),
  read: vi.fn(),
  workouts: vi.fn(async () => []),
  plans: vi.fn(async () => []),
  user: { id: 'u', timezone: 'America/Los_Angeles' }
}))
vi.mock('../../../server/utils/db', () => {
  const nutrition = {
    findMany: db.list,
    findUniqueOrThrow: db.source,
    findUnique: db.target,
    update: db.update,
    create: db.create,
    findFirst: vi.fn(),
    updateMany: db.reset
  }
  return {
    prisma: {
      nutrition,
      user: { findFirst: async () => db.user, findUnique: async () => db.user },
      $transaction: (fn: (tx: unknown) => unknown) => fn({ nutrition }),
      $disconnect: vi.fn()
    }
  }
})
vi.mock('../../../server/utils/services/metabolicService', () => ({
  metabolicService: {
    repairMetabolicChain: db.repair,
    getMetabolicStateForDate: db.read,
    getDailyTimeline: async () => ({ points: [], liveStatus: { percentage: 50 } }),
    getWaveRange: async () => ({ points: [] })
  }
}))
vi.mock('../../../server/utils/nutrition-domain', () => ({
  calculateEnergyTimeline: () => [{ time: '12:00', level: 50 }]
}))
vi.mock('@prisma/client', () => ({
  PrismaClient: class {
    user = { findFirst: async () => db.user }
    userNutritionSettings = { findUnique: vi.fn() }
    nutrition = { findFirst: vi.fn() }
    workout = { findMany: db.workouts }
    plannedWorkout = { findMany: db.plans }
    $disconnect = vi.fn()
  }
}))
vi.mock('@prisma/adapter-pg', () => ({ PrismaPg: vi.fn() }))
vi.mock('pg', () => ({
  default: {
    Pool: class {
      end = vi.fn()
    }
  }
}))

beforeEach(() => {
  vi.stubEnv('DATABASE_URL', 'mock')
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
it('rejects a write without an explicit user before reading nutrition records', async () => {
  const previous = process.exitCode
  try {
    db.list.mockResolvedValue([])
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await fixDates.parseAsync(['--apply'], { from: 'user' })
    expect(process.exitCode).toBe(1)
    expect(db.list).not.toHaveBeenCalled()
  } finally {
    process.exitCode = previous
  }
})
it('moves only misplaced meals and recomputes both days from fresh data', async () => {
  const moved = {
    logged_at: '2026-03-08T03:00:00Z',
    calories: 100.6,
    protein: 7,
    carbs: 10,
    fat: 3
  }
  const stays = { logged_at: '2026-03-09T01:00:00Z', calories: 15, protein: 1 }
  const legacy = { date: '2026-03-09', calories: 7.8 }
  const row = {
    id: 's',
    userId: 'u',
    date: new Date('2026-03-08'),
    user: db.user,
    dinner: [moved, stays, legacy],
    lunch: [{ date: '2026-03-08', calories: 5 }]
  }
  db.list.mockResolvedValue([row])
  db.source.mockResolvedValue({ ...row, dinner: [...row.dinner, { calories: 12 }] })
  db.target.mockResolvedValueOnce({ id: 't', dinner: [{ calories: 20, protein: 3 }] })
  await fixDates.parseAsync([], { from: 'user' })
  expect(db.update).not.toHaveBeenCalled()
  expect(console.log).toHaveBeenCalledWith(
    expect.stringMatching(/dinner.*2026-03-08T03:00:00Z.*2026-03-07/)
  )
  await fixDates.parseAsync(['--apply', '--user', 'test@example.invalid'], { from: 'user' })
  const [source, target] = db.update.mock.calls.map(([args]) => args.data)
  expect(source).toMatchObject({
    dinner: [stays, { calories: 12 }],
    calories: 32,
    protein: 1,
    fat: 0,
    carbs: 0
  })
  expect(source).not.toHaveProperty('lunch')
  expect(db.target.mock.calls[0]![0].where.userId_date.date).toEqual(new Date('2026-03-07'))
  expect(target).toMatchObject({
    dinner: [{ calories: 20, protein: 3 }, moved],
    calories: 121,
    protein: 10,
    carbs: 10,
    fat: 3
  })
  expect(db.create.mock.calls[0]![0].data).toMatchObject({
    date: new Date('2026-03-09'),
    calories: 8,
    dinner: [legacy]
  })
})
it('reads both days without repairing the chain unless requested', async () => {
  db.read.mockResolvedValue({ startingGlycogen: 50 })
  db.repair.mockResolvedValue({ startingGlycogen: 50 })
  await debug.parseAsync(['--date', '2026-03-08'], { from: 'user' })
  expect(db.read).toHaveBeenCalledWith('u', new Date('2026-03-09'))
  expect(db.reset).not.toHaveBeenCalled()
  expect(db.repair).not.toHaveBeenCalled()
  await debug.parseAsync(['--date', '2026-03-08', '--recalculate'], { from: 'user' })
  expect(db.repair).toHaveBeenCalledTimes(2)
})
it('uses a 23-hour local day for workout timestamps and the stored day for plans', async () => {
  await metabolic.parseAsync(['u', '2026-03-08'], { from: 'user' })
  expect(db.workouts).toHaveBeenCalledWith(
    expect.objectContaining({
      where: expect.objectContaining({
        date: {
          gte: new Date('2026-03-08T08:00:00Z'),
          lte: new Date('2026-03-09T06:59:59.999Z')
        }
      })
    })
  )
  expect(db.plans).toHaveBeenCalledWith(
    expect.objectContaining({ where: { userId: 'u', date: new Date('2026-03-08') } })
  )
})
