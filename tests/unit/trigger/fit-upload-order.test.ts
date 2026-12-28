import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runIngestFitFile } from '../../../trigger/ingest-fit-file'

/**
 * The upload endpoint and the import together: whatever the order of uploads and jobs, the workout
 * ends with the data of the file that was accepted last, and is linked to that file.
 */
const { db, parts, matches } = vi.hoisted(() => {
  vi.stubGlobal('defineRouteMeta', () => {})
  return {
    db: {
      files: [] as any[],
      workout: null as any,
      streams: null as any,
      jobs: [] as any[],
      onSave: null as null | (() => Promise<unknown>)
    },
    parts: vi.fn(),
    matches: (file: any, { createdAt, ...where }: any) =>
      Object.entries(where).every(([key, value]) => file[key] === value) &&
      (!createdAt?.lte || file.createdAt <= createdAt.lte) &&
      (!createdAt?.gt || file.createdAt > createdAt.gt)
  }
})

vi.mock('h3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('h3')>()),
  defineEventHandler: (fn: unknown) => fn,
  readMultipartFormData: parts
}))
vi.mock('@trigger.dev/sdk/v3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@trigger.dev/sdk/v3')>()),
  logger: { log: vi.fn(), error: vi.fn(), warn: vi.fn() }
}))
vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../server/utils/auth-guard', () => ({ requireAuth: async () => ({ id: 'user-1' }) }))
vi.mock('../../../server/utils/task-dispatcher', () => ({
  dispatchTask: vi.fn(async (_task, payload) => ({ id: `job-${db.jobs.push(payload)}` }))
}))
vi.mock('../../../server/utils/db', () => {
  const find = async ({ where }: any) => {
    const found = db.files.filter((file) => matches(file, where))
    return structuredClone(found.find((file) => file.workoutId) ?? found[0] ?? null)
  }
  return {
    prisma: {
      $transaction(fn: any) {
        return fn(this)
      },
      $executeRaw: vi.fn(),
      workout: {
        findUnique: async () =>
          db.workout && {
            id: db.workout.id,
            fitFile: db.files.find((file) => file.workoutId === db.workout.id) ?? null
          },
        updateMany: vi.fn()
      },
      fitFile: {
        findUnique: find,
        findFirst: find,
        create: async ({ data }: any) => {
          const file = { id: `file-${db.files.length + 1}-${data.hash}`, workoutId: null, ...data }
          db.files.push(file)
          return file
        },
        update: async ({ where, data }: any) =>
          Object.assign(
            db.files.find((file) => matches(file, where)),
            data
          ),
        updateMany: async ({ where, data }: any) => {
          const files = db.files.filter((file) => matches(file, where))
          files.forEach((file) => Object.assign(file, data))
          return { count: files.length }
        },
        deleteMany: async ({ where }: any) => {
          db.files = db.files.filter((file) => !matches(file, where))
        }
      }
    }
  }
})
vi.mock('../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getForActivityType: async () => null }
}))
vi.mock('../../../server/utils/shared-lock', () => ({
  waitForSharedLock: async () => async () => {}
}))
vi.mock('../../../server/utils/fit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/fit')>()),
  // A file's text is its calories, and "gps" for one with a route.
  parseFitFile: async (data: Buffer) => {
    if (data.toString() === 'broken') throw new Error('Missing FIT in header')
    const [calories, gps] = data.toString().split(' ')
    const start = Date.parse('2026-06-01T06:00:00.000Z')
    return {
      sessions: [
        { start_time: new Date(start), sport: 'running', total_calories: Number(calories) }
      ],
      laps: [],
      events: [],
      device_infos: [],
      records: [0, 10, 20].map((second) => ({
        timestamp: new Date(start + second * 1000),
        elapsed_time: second,
        heart_rate: 120,
        ...(gps ? { position_lat: 47.5, position_long: 19 } : {})
      }))
    }
  }
}))
vi.mock('../../../server/utils/trigger-workout-deduplication', () => ({
  triggerWorkoutDeduplicationIfEnabled: vi.fn()
}))
vi.mock('../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: {
    getByExternalId: async () => db.workout,
    upsert: async (_user: any, _source: any, _id: any, create: any, update: any) => {
      const during = db.onSave
      db.onSave = null
      await during?.()
      db.workout = db.workout ? { ...db.workout, ...update } : { id: 'workout-1', ...create }
      return { record: db.workout }
    },
    markAnalysisOutdated: vi.fn()
  }
}))
vi.mock('../../../server/utils/repositories/workoutStreamRepository', () => ({
  workoutStreamRepository: {
    upsert: async (_id: any, data: any) => (db.streams = data),
    findByWorkoutIdOrThrow: async () => db.streams,
    findExtrasMetaByWorkoutIds: async () => new Map()
  }
}))
vi.mock('../../../server/utils/notifications', () => ({ createUserNotification: vi.fn() }))
vi.mock('../../../server/utils/calculate-workout-stress', () => ({
  calculateWorkoutStress: vi.fn()
}))

const send = async (file: string, flags: string[] = ['refreshExisting']) => {
  vi.advanceTimersByTime(1000)
  parts.mockResolvedValue([
    { name: 'file', filename: 'run.fit', data: Buffer.from(file) },
    {
      name: 'metadata',
      data: Buffer.from(JSON.stringify({ source: 'healthkit', platformSessionId: 's1' }))
    },
    ...flags.map((name) => ({ name, data: Buffer.from('true') }))
  ])
  const handler = (await import('../../../server/api/workouts/upload-fit.post')).default
  const result = (await handler({ context: {} } as any)) as any
  return { ...result.results.items[0], confirmOnly: result.confirmOnly }
}
const confirm = (file: string) => send(file, ['confirmOnly', 'refreshExisting'])
/** Runs the job of the nth upload that was queued, counted from 1. */
const work = (job: number) => runIngestFitFile(db.jobs[job - 1])
const linked = () =>
  db.files.filter((file) => file.workoutId).map((file) => file.fileData.toString())

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  Object.assign(db, { files: [], workout: null, streams: null, jobs: [], onSave: null })
})

it('tells that a file was refused, until it is sent again', async () => {
  await send('broken')
  await expect(confirm('broken')).resolves.toMatchObject({ state: 'queued' })
  await work(1)
  await expect(confirm('broken')).resolves.toMatchObject({ state: 'failed' })

  await expect(send('broken')).resolves.toMatchObject({ state: 'queued' })
  await expect(confirm('broken')).resolves.toMatchObject({ state: 'queued' })
  expect(db.files).toHaveLength(1)
  await work(2)
  await expect(confirm('broken')).resolves.toMatchObject({ state: 'failed' })
})

it('does not call a file refused that was sent again meanwhile', async () => {
  await send('broken')
  const { createUserNotification } = await import('../../../server/utils/notifications')
  await work(1)
  await send('broken')
  // The first job ends late
  const { markFitFileRejected } = await import('../../../server/utils/fit-file-versions')
  await markFitFileRejected(db.files[0].id, new Date(Date.now() - 500))
  await expect(confirm('broken')).resolves.toMatchObject({ state: 'queued' })
  expect(createUserNotification).toHaveBeenCalled()
})

type Step = string | number
describe('the file that was accepted last wins', () => {
  // Text is an upload, a number runs that job.
  it.each<[string, Step[], string]>([
    ['two first uploads, in order', ['600', '400', 1, 2], '400'],
    ['two first uploads, the later one first', ['600', '400', 2, 1], '400'],
    ['a change of a stored workout', ['600', 1, '400', 2], '400'],
    ['two changes, the later one first', ['600', 1, '400', '500', 3, 2], '500'],
    ['a change taken back before it ran', ['600', 1, '400', '600', 2], '600'],
    ['a change taken back after it ran', ['600', 1, '400', 2, '600', 3], '600'],
    ['a first upload sent again after another', ['600', '400', '600', 1, 2, 3], '600'],
    ['the same, jobs in reverse', ['600', '400', '600', 3, 2, 1], '600'],
    ['the same, the other one first', ['600', '400', '600', 2, 1, 3], '600'],
    ['a job that runs twice', ['600', '400', 1, 2, 1], '400']
  ])('%s', async (_name, steps, expected) => {
    for (const step of steps) await (typeof step === 'number' ? work(step) : send(step))

    expect(db.workout.calories).toBe(Number(expected))
    expect(linked()).toEqual([expected])
    expect(db.files).toHaveLength(1)
    await expect(send(expected)).resolves.toMatchObject({ state: 'stored', refreshed: true })
  })

  it('also when the earlier file comes back while the later one is being saved', async () => {
    await send('600')
    await work(1)
    await send('400')
    db.onSave = async () => {
      await expect(send('600')).resolves.toMatchObject({ state: 'queued' })
    }
    await work(2)
    await work(3)

    expect(db.workout.calories).toBe(600)
    expect(linked()).toEqual(['600'])
  })

  it('also when a replacement was cut off and both files come again', async () => {
    await send('600')
    await work(1)
    await send('400')
    db.onSave = async () => {
      throw new Error('connection lost')
    }
    await expect(work(2)).rejects.toThrow('connection lost')

    // The workout may hold a part of the new file, so the old one is not confirmed.
    await expect(confirm('600')).resolves.toMatchObject({ state: 'unknown' })
    await expect(send('600')).resolves.toMatchObject({ state: 'queued' })
    await work(2)
    await work(3)

    expect(db.workout.calories).toBe(600)
    expect(linked()).toEqual(['600'])
    expect(db.files).toHaveLength(1)
  })

  it('keeps the route of a first upload when the next one lacks it', async () => {
    await send('600 gps')
    await send('600')
    await work(1)
    await work(2)

    expect(linked()).toEqual(['600'])
    expect(db.streams.latlng).toEqual(Array(3).fill([47.5, 19]))
  })
})

describe('a confirmOnly upload', () => {
  it('tells where the file is and changes nothing', async () => {
    await expect(confirm('600')).resolves.toMatchObject({ state: 'unknown', confirmOnly: true })
    expect(db.files).toEqual([])

    await send('600')
    const acceptedAt = db.files[0].createdAt
    const waiting = await confirm('600')
    expect(waiting).toMatchObject({ state: 'queued' })
    expect(waiting).not.toHaveProperty('refreshed')
    expect(db.files).toMatchObject([{ createdAt: acceptedAt }])
    expect(db.jobs).toHaveLength(1)

    await work(1)
    await expect(confirm('600')).resolves.toMatchObject({ refreshed: true, workoutId: 'workout-1' })
    await expect(confirm('400')).resolves.toMatchObject({ state: 'unknown' })
    expect(db.jobs).toHaveLength(1)
  })
})
