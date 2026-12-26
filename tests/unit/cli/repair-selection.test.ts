import { beforeEach, expect, it, vi } from 'vitest'
import clean from '../../../cli/db/clean-fit'
import feel from '../../../cli/backfill/feel'
import parsing from '../../../cli/backfill/intervals-parsing'
import planned from '../../../cli/backfill/planned-workouts'
import zones from '../../../cli/db/migrate-zones'
import watts from '../../../cli/backfill/max-watts'

const db = vi.hoisted(() => ({
  list: vi.fn(),
  remove: vi.fn(),
  plans: vi.fn(),
  update: vi.fn(),
  profiles: vi.fn(),
  execute: vi.fn()
}))
vi.mock('../../../server/utils/db', () => ({
  prisma: { sportSettings: { findMany: db.profiles }, $disconnect: vi.fn() }
}))
vi.mock('@prisma/client', async (original) => ({
  ...(await original<typeof import('@prisma/client')>()),
  PrismaClient: class {
    workout = { findMany: db.list }
    fitFile = { findMany: db.list, deleteMany: db.remove }
    plannedWorkout = { findMany: db.plans, update: db.update }
    $disconnect = vi.fn()
    $executeRaw = db.execute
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
  vi.clearAllMocks()
})
const page = Array.from({ length: 500 }, (_, i) => ({
  id: String(i),
  user: { email: 'test@example.invalid' }
}))
it('pages past deleted orphans and rechecks orphan status for the listed ids only', async () => {
  db.list.mockResolvedValueOnce(page).mockResolvedValueOnce([{ id: 'last', user: {} }])
  db.remove.mockResolvedValue({ count: 1 })
  await clean.parseAsync([], { from: 'user' })
  const [first, second] = db.list.mock.calls
  expect(first![0]).toMatchObject({ take: 500, orderBy: { id: 'asc' } })
  expect(first![0].select).not.toHaveProperty('fileData')
  expect(second![0].where.id).toEqual({ gt: '499' })
  expect(db.remove.mock.calls[1]![0].where).toEqual({ workoutId: null, id: { in: ['last'] } })
})
it('honors a partial last page', async () => {
  db.list.mockResolvedValueOnce(page).mockResolvedValueOnce([])
  await feel.parseAsync(['--limit', '501'], { from: 'user' })
  expect(db.list.mock.calls.map(([args]) => args.take)).toEqual([500, 1])
})
it.each([planned, parsing])(
  'only normalizes matching Intervals events in $name',
  async (command) => {
    db.plans.mockResolvedValue(
      ['local', '42', '43'].map((id) => ({
        id,
        externalId: id,
        userId: 'u',
        durationSec: null,
        rawJson: { id: 42, start_date_local: '2026-03-08T10:00:00', duration: 1800 }
      }))
    )
    await command.parseAsync([], { from: 'user' })
    expect(db.update.mock.calls.map(([args]) => args.where.id)).toEqual(['42'])
  }
)
it('restricts zone recomputation to default profiles', async () => {
  db.profiles.mockResolvedValue([])
  await zones.parseAsync(['--recompute-zones'], { from: 'user' })
  expect(db.profiles.mock.calls[0]![0].where).toEqual({ isDefault: true })
})
it('excludes manual and unusable power before limiting the update', async () => {
  await watts.parseAsync(['--limit', '1'], { from: 'user' })
  const [parts, candidates] = db.execute.mock.calls[0]!
  expect(candidates.sql).toMatch(
    /maxWatts.*ANY\("manuallyEditedFields"\)[\s\S]*WHERE round\(watts\) BETWEEN 1[\s\S]*LIMIT/
  )
  expect(candidates.values).toEqual([1])
  expect(parts.join('?')).toContain('ANY(w."manuallyEditedFields")')
})

it.each([planned, parsing])(
  'protects edited plans and updates only available fields in $name',
  async (command) => {
    const plan = {
      id: 'p',
      externalId: '42',
      userId: 'u',
      durationSec: null,
      distanceMeters: 5000,
      tss: 77,
      workIntensity: 0.7,
      structuredWorkout: { steps: [{ duration: 15 }] },
      rawJson: { id: 42, start_date_local: '2026-03-08T10:00:00', duration: 1800 }
    }
    db.plans.mockResolvedValueOnce([plan])
    await command.parseAsync([], { from: 'user' })
    expect(db.update.mock.calls[0]![0].data).toStrictEqual({ durationSec: 1800 })
    const guard = { modifiedLocally: false, syncConflict: false }
    expect(db.plans.mock.calls[0]![0].where).toMatchObject(guard)
    expect(db.update.mock.calls[0]![0].where).toMatchObject(guard)
  }
)

it('fills distance without replacing a saved structure, intensity or TSS', async () => {
  db.plans.mockResolvedValueOnce([
    {
      id: 'p',
      externalId: '42',
      userId: 'u',
      durationSec: null,
      distanceMeters: null,
      tss: 77,
      workIntensity: 0.7,
      structuredWorkout: { steps: [{ duration: 15 }] },
      rawJson: {
        id: 42,
        start_date_local: '2026-03-08T10:00:00',
        distance: 5000,
        tss: 60,
        icu_intensity: 50,
        steps: [{ duration: 120 }]
      }
    }
  ])
  await planned.parseAsync([], { from: 'user' })
  expect(db.update.mock.calls[0]![0].data).toStrictEqual({ distanceMeters: 5000 })
})
it('does not infer a maximum from average power', async () => {
  await watts.parseAsync([], { from: 'user' })
  expect(db.execute.mock.calls[0]![1].sql).not.toContain('averageWatts')
})
