import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  loadFtpHistory,
  userRepository
} from '../../../../../server/utils/repositories/userRepository'

const db = vi.hoisted(() => ({
  workouts: [] as any[],
  changes: [] as any[],
  profiles: [] as any[],
  userFtp: null as number | null
}))

vi.mock('../../../../../server/utils/db', () => {
  const inRange = (date: Date, range: any) =>
    (!range.lte || date <= range.lte) && (!range.gt || date > range.gt)
  const first = (rows: any[], order: string) =>
    rows.sort((a, b) => (order === 'desc' ? b.date - a.date : a.date - b.date))[0] ?? null
  return {
    prisma: {
      user: { findUnique: vi.fn(async () => ({ ftp: db.userFtp })) },
      workout: {
        findMany: vi.fn(async () =>
          db.workouts
            .filter((w) => w.ftp > 0 && !w.isDuplicate)
            .map((w) => ({ ...w, intensity: w.intensity ?? null }))
            .sort((a, b) => a.date - b.date)
        ),
        groupBy: vi.fn(async () => db.workouts.map(({ type }) => ({ type }))),
        findFirst: vi.fn(async ({ where, orderBy }) =>
          first(
            db.workouts.filter(
              (w) =>
                w.ftp > 0 &&
                !!w.isDuplicate === where.isDuplicate &&
                where.OR.some(({ type }: any) => type === w.type) &&
                (!where.AND || w.source === 'intervals' || w.intensity) &&
                inRange(w.date, where.date)
            ),
            orderBy.date
          )
        )
      },
      metricHistory: {
        findMany: vi.fn(async ({ where }) =>
          db.changes.filter((c) => c.source === where.source).sort((a, b) => a.date - b.date)
        ),
        findFirst: vi.fn(async ({ where, orderBy }) =>
          first(
            db.changes.filter((c) => c.source === where.source && inRange(c.date, where.date)),
            orderBy.date
          )
        )
      }
    }
  }
})

vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getByUserId: vi.fn(async () => db.profiles)
  }
}))

const day = (date: string) => new Date(`${date}T10:00:00Z`)
const workout = (date: string, ftp: number, type = 'Ride', rest = {}) => ({
  date: day(date),
  ftp,
  type,
  ...rest
})
const change = (date: string, value: number, oldValue: number, source = 'MANUAL') => ({
  date: day(date),
  value,
  oldValue,
  source
})
const ftpOf = async (date: string, type = 'Ride') => {
  const ftp = await userRepository.findFtpForDate('user-1', day(date), type)
  // The history that charts load at once gives the same answers
  const history = await loadFtpHistory('user-1')
  expect(await userRepository.findFtpForDate('user-1', day(date), type, history)).toBe(ftp)
  return ftp
}

describe('the FTP of a workout (CW-1392)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: day('2026-07-01') })
    Object.assign(db, { workouts: [], changes: [], profiles: [], userFtp: 280 })
    return () => vi.useRealTimers()
  })

  it('does not come from another sport', async () => {
    db.workouts = [workout('2026-03-01', 250, 'VirtualRide'), workout('2026-03-02', 320, 'Run')]
    expect(await ftpOf('2026-03-03')).toBe(250)
    expect(await ftpOf('2026-03-03', 'TrailRun')).toBe(320)
    expect(await ftpOf('2026-03-03', 'Rowing')).toBe(280)
  })

  it('does not come from a duplicate', async () => {
    db.workouts = [
      workout('2026-03-01', 250),
      workout('2026-03-02', 200, 'Ride', { isDuplicate: true })
    ]
    expect(await ftpOf('2026-03-03')).toBe(250)
  })

  it('is the one of the profile for a new workout, whatever older ones say', async () => {
    db.workouts = [workout('2026-06-28', 250)]
    expect(await ftpOf('2026-07-01')).toBe(280)
    db.profiles = [{ id: 'ride', types: ['Ride'], ftp: 300 }]
    expect(await ftpOf('2026-07-01')).toBe(300)
  })

  it('is the one of its time for an old workout', async () => {
    db.workouts = [workout('2025-01-01', 220), workout('2026-01-01', 250)]
    expect(await ftpOf('2025-06-01')).toBe(220)
    // Before the first known one, that one is closer than the one of today
    expect(await ftpOf('2024-06-01')).toBe(220)
  })

  it('follows a change the athlete made', async () => {
    // The last one was calculated with the outdated value
    db.workouts = [workout('2026-01-01', 250), workout('2026-04-01', 250)]
    db.changes = [change('2026-03-01', 265, 250)]
    expect(await ftpOf('2026-02-01')).toBe(250)
    expect(await ftpOf('2026-05-01')).toBe(265)

    db.workouts.push(workout('2026-04-15', 275))
    expect(await ftpOf('2026-05-01')).toBe(275)

    db.workouts = []
    expect(await ftpOf('2026-02-01')).toBe(250)
  })

  it('ignores proposals, and general changes for a sport with its own FTP', async () => {
    db.workouts = [workout('2026-01-01', 250)]
    db.changes = [change('2026-03-01', 265, 250, 'AUTOMATIC')]
    expect(await ftpOf('2026-05-01')).toBe(250)

    db.workouts = [workout('2026-01-01', 320, 'Run', { intensity: 0.8 })]
    db.changes = [change('2026-03-01', 265, 250)]
    db.profiles = [{ id: 'run', types: ['Run'], ftp: 330 }]
    expect(await ftpOf('2026-05-01', 'Run')).toBe(320)
  })

  it('is the one from before a change that the athlete made after the workout', async () => {
    db.changes = [change('2026-06-30', 280, 250)]
    expect(await ftpOf('2026-06-29')).toBe(250)
    expect(await ftpOf('2026-07-01')).toBe(280)

    // Not for a sport with an FTP of its own
    db.profiles = [{ id: 'run', types: ['Run'], ftp: 330 }]
    expect(await ftpOf('2026-06-29', 'Run')).toBe(330)
  })

  it('does not come from an old calculation with the FTP of another sport', async () => {
    db.profiles = [{ id: 'run', types: ['Run'], ftp: 330 }]
    db.workouts = [workout('2026-03-01', 280, 'Run')]
    expect(await ftpOf('2026-04-01', 'Run')).toBe(330)

    db.workouts.push(workout('2026-02-01', 310, 'Run', { source: 'intervals' }))
    expect(await ftpOf('2026-04-01', 'Run')).toBe(310)
  })

  it('does not come from a kind of ride with another profile', async () => {
    const intensity = 0.8
    db.workouts = [
      workout('2026-03-01', 240, 'VirtualRide', { intensity }),
      workout('2026-03-02', 270, 'Ride', { intensity })
    ]
    expect(await ftpOf('2026-04-01', 'VirtualRide')).toBe(270)
    db.profiles = [
      { id: 'road', types: ['Ride'], ftp: 280 },
      { id: 'indoor', types: ['VirtualRide'], ftp: 250 }
    ]
    expect(await ftpOf('2026-04-01', 'VirtualRide')).toBe(240)
    expect(await ftpOf('2026-04-01', 'GravelRide')).toBe(270)
  })

  it('uses the FTP history of the profile supplying the gravel threshold', async () => {
    db.profiles = [
      { id: 'road', types: ['Ride'], ftp: 280 },
      { id: 'gravel', types: ['GravelRide'], lthr: 155 }
    ]
    db.workouts = [workout('2026-03-02', 270, 'Ride', { intensity: 0.8 })]
    expect(await ftpOf('2026-04-01', 'GravelRide')).toBe(270)
  })

  it('does not carry an old ride FTP past a manual clear', async () => {
    db.userFtp = null
    db.workouts = [workout('2026-01-02', 250)]
    db.changes = [change('2026-03-01', 0, 250)]
    expect(await ftpOf('2026-02-01')).toBe(250)
    expect(await ftpOf('2026-04-01')).toBeNull()
    expect(await ftpOf('2026-07-01')).toBeNull()

    db.workouts.push(workout('2026-05-01', 260, 'Ride', { source: 'intervals' }))
    expect(await ftpOf('2026-06-01')).toBe(260)
  })

  it('keeps the gap between clearing and entering an FTP, even on a recent ride', async () => {
    db.changes = [change('2026-03-01', 0, 250), { ...change('2026-06-30', 280, 0), oldValue: null }]
    expect(await ftpOf('2026-02-01')).toBe(250)
    expect(await ftpOf('2026-04-01')).toBeNull()
    expect(await ftpOf('2026-06-29')).toBeNull()
    expect(await ftpOf('2026-07-01')).toBe(280)
  })

  it('is the first one ever entered for the time before it', async () => {
    db.userFtp = 250
    db.changes = [
      { ...change('2026-02-01', 200, 0), oldValue: null },
      change('2026-03-01', 250, 200)
    ]
    expect(await ftpOf('2026-01-01')).toBe(200)
    expect(await ftpOf('2026-02-15')).toBe(200)
    expect(await ftpOf('2026-04-01')).toBe(250)
  })

  it('is unknown when nothing is set', async () => {
    db.userFtp = null
    expect(await ftpOf('2026-05-01')).toBeNull()
  })
})
