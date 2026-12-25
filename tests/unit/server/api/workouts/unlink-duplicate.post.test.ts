import { beforeEach, describe, expect, it, vi } from 'vitest'

import unlinkDuplicateHandler from '../../../../../server/api/workouts/[id]/unlink-duplicate.post'
import mergeHandler from '../../../../../server/api/workouts/merge.post'
import { pbDetectionService } from '../../../../../server/utils/services/pbDetectionService'
import { deduplicationService } from '../../../../../server/utils/services/deduplicationService'

// Hoisted so the globals exist when the handler modules are evaluated.
const db = vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('defineRouteMeta', () => {})
  vi.stubGlobal('getRouterParam', (event: any, key: string) => event.context.params[key])
  vi.stubGlobal('readBody', async (event: any) => event.body)
  vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
  vi.stubGlobal('recalculateStressAfterDate', async () => {})
  return { workouts: [] as any[] }
})

vi.mock('@trigger.dev/sdk/v3', () => ({ logger: { log: vi.fn(), warn: vi.fn() } }))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn(async () => ({ user: { id: 'user-1' } }))
}))
vi.mock('../../../../../server/utils/db', () => {
  const matches = (row: any, where: any): boolean =>
    Object.entries(where).every(([key, value]: [string, any]) => {
      if (key === 'OR') return value.some((clause: any) => matches(row, clause))
      if (value?.in) return value.in.includes(row[key])
      if (value && typeof value === 'object' && 'not' in value) return row[key] !== value.not
      return row[key] === value
    })
  const client: any = {
    workout: {
      findFirst: async ({ where }: any) => {
        const row = db.workouts.find((w) => matches(w, where))
        return row ? { ...row } : null
      },
      findMany: async ({ where }: any) =>
        db.workouts.filter((w) => matches(w, where)).map((w) => ({ ...w })),
      update: async ({ where, data }: any) => {
        const { separatedFromIds, ...rest } = data
        const row = db.workouts.find((w) => w.id === where.id)!
        Object.assign(row, rest, separatedFromIds && { separatedFromIds: separatedFromIds.set })
      },
      updateMany: async ({ where, data }: any) =>
        db.workouts.filter((w) => matches(w, where)).forEach((w) => Object.assign(w, data))
    },
    personalBest: { updateMany: async () => ({ count: 0 }) }
  }
  client.$transaction = async (fn: any) => fn(client)
  return { prisma: client }
})

const copy = (id: string, source: string, duplicateOf: string | null = null) => ({
  id,
  userId: 'user-1',
  source,
  externalId: id,
  type: 'Ride',
  title: 'Ride',
  date: new Date('2026-03-28T12:00:00Z'),
  durationSec: 3600,
  isDuplicate: Boolean(duplicateOf),
  duplicateOf,
  plannedWorkoutId: null,
  autoLinkDisabledAt: null,
  separatedFromIds: [] as string[]
})

const separate = (id: string) => (unlinkDuplicateHandler as any)({ context: { params: { id } } })
const merge = (primaryWorkoutId: string, secondaryWorkoutId: string) =>
  (mergeHandler as any)({ body: { primaryWorkoutId, secondaryWorkoutId } })
const groups = (workouts = db.workouts) =>
  deduplicationService
    .findDuplicateGroups(workouts)
    .map((group) => group.workouts.map((w) => w.id).sort())
const row = (id: string) => db.workouts.find((w) => w.id === id)

describe('POST /api/workouts/[id]/unlink-duplicate', () => {
  const reconcile = vi.spyOn(pbDetectionService, 'reconcileWorkout')
  const detect = vi.spyOn(pbDetectionService, 'detectPBs')
  beforeEach(() => {
    reconcile.mockReset().mockResolvedValue()
    detect.mockReset().mockResolvedValue([])
    db.workouts = [
      copy('garmin', 'garmin'),
      copy('strava', 'strava', 'garmin'),
      copy('whoop', 'whoop', 'garmin')
    ]
  })

  it('keeps deduplication from merging the separated activity again', async () => {
    await separate('strava')

    expect(row('strava')).toMatchObject({ isDuplicate: false, duplicateOf: null })
    expect(row('strava').separatedFromIds.sort()).toEqual(['garmin', 'whoop'])
    expect(groups()).toEqual([])
    expect(groups([...db.workouts].reverse())).toEqual([])
  })

  it('does not merge them through a copy that arrives later', async () => {
    await separate('strava')
    db.workouts.push(copy('wahoo', 'wahoo'))

    const together = () =>
      [...groups(), ...groups([...db.workouts].reverse())].filter(
        (ids) => ids.includes('strava') && ids.some((id) => ['garmin', 'whoop'].includes(id))
      )
    expect(together()).toEqual([])

    // Once merged, the new copy stands for the activity that strava was separated from.
    Object.assign(row('garmin'), { isDuplicate: true, duplicateOf: 'wahoo' })
    Object.assign(row('whoop'), { duplicateOf: 'wahoo' })
    expect([...groups(), ...groups([...db.workouts].reverse())].flat()).not.toContain('strava')
  })

  it.each([
    ['garmin', 'strava'],
    ['strava', 'garmin'],
    ['strava', 'whoop']
  ])('is lifted by merging %s and %s by hand', async (primary, secondary) => {
    await separate('strava')
    await merge(primary, secondary)

    expect(db.workouts.map((w) => w.separatedFromIds)).toEqual([[], [], []])
  })

  it('merging another activity by hand leaves the separation alone', async () => {
    db.workouts.push(copy('manual', 'manual'))
    await separate('strava')
    await merge('garmin', 'manual')

    expect(row('strava').separatedFromIds.sort()).toEqual(['garmin', 'whoop'])
  })

  it('works the records of both activities out again once they are apart', async () => {
    reconcile.mockImplementation(async () => expect(row('strava').isDuplicate).toBe(false))
    await separate('strava')

    expect(reconcile).toHaveBeenCalledExactlyOnceWith('user-1', 'garmin')
    expect(detect).toHaveBeenCalledExactlyOnceWith('strava')
    expect(reconcile.mock.invocationCallOrder[0]!).toBeLessThan(detect.mock.invocationCallOrder[0]!)
  })
})
