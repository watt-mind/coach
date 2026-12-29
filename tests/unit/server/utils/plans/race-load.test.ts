import { beforeEach, describe, expect, it, vi } from 'vitest'
import { loadRaceLoads } from '../../../../../server/utils/plans/race-load'
import { prisma } from '../../../../../server/utils/db'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    event: { findMany: vi.fn() },
    plannedWorkout: { findMany: vi.fn() },
    workout: { findMany: vi.fn() }
  }
}))

const day = (date: string) => new Date(`${date}T00:00:00Z`)
const event = (id: string, date: string, data: object = {}) => ({
  id,
  externalId: id,
  source: 'manual',
  title: id,
  date: day(date),
  endDate: null,
  startTime: null,
  type: 'Run',
  subType: null,
  distance: null,
  expectedDuration: null,
  priority: 'A',
  ...data
})
const load = () =>
  loadRaceLoads('user-1', day('2027-01-04'), day('2027-01-17'), 'UTC', [
    { date: day('2027-01-16'), tss: 90 }
  ])

describe('loadRaceLoads', () => {
  beforeEach(() => {
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(prisma.workout.findMany).mockResolvedValue([])
  })

  it('rates a race by its expected time and lists one without as unknown', async () => {
    const events = [
      event('Marathon', '2027-01-10', { expectedDuration: 4 }),
      event('Trail', '2027-01-12'),
      // Its day has a session with a load already
      event('Parkrun', '2027-01-16')
    ]
    vi.mocked(prisma.event.findMany)
      .mockResolvedValueOnce(events.filter((e) => e.expectedDuration) as any)
      .mockResolvedValueOnce(events as any)

    const races = await load()

    expect(races.workloads).toEqual([{ date: day('2027-01-10'), tss: 256 }])
    expect(races.unknown).toEqual([{ date: '2027-01-12', title: 'Trail' }])
  })

  it('leaves an imported race to its planned workout', async () => {
    const imported = event('42', '2027-01-10', { source: 'intervals', expectedDuration: 4 })
    vi.mocked(prisma.event.findMany).mockResolvedValue([imported] as any)
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
      { id: 'plan', externalId: '42', date: day('2027-01-10'), type: 'Run', durationSec: 14400 }
    ] as any)

    const races = await loadRaceLoads('user-1', day('2027-01-04'), day('2027-01-17'), 'UTC', [
      { date: day('2027-01-10'), tss: 260 }
    ])

    expect(races).toEqual({ workloads: [], unknown: [] })
  })
})
