import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../server/utils/db'
import { createUserNotification } from '../../../server/utils/notifications'
import { parseFitFile } from '../../../server/utils/fit'
import { ingestFitFile } from '../../../trigger/ingest-fit-file'

const db = vi.hoisted(() => ({
  files: [] as any[],
  workouts: [] as any[],
  streams: new Map<string, any>()
}))

vi.mock('@trigger.dev/sdk/v3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@trigger.dev/sdk/v3')>()),
  task: vi.fn((config) => config),
  logger: { log: vi.fn(), error: vi.fn(), warn: vi.fn() }
}))
vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    fitFile: {
      findUnique: vi.fn(
        async ({ where }: any) =>
          db.files.find((file) =>
            Object.entries(where).every(([key, value]) => file[key] === value)
          ) ?? null
      ),
      update: vi.fn(async ({ where, data }: any) =>
        Object.assign(
          db.files.find((file) => file.id === where.id),
          data
        )
      ),
      delete: vi.fn(async ({ where }: any) => {
        db.files = db.files.filter((file) => file.id !== where.id)
      })
    }
  }
}))
vi.mock('../../../server/utils/fit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/fit')>()),
  parseFitFile: vi.fn()
}))
vi.mock('../../../server/utils/notifications', () => ({ createUserNotification: vi.fn() }))
vi.mock('../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: {
    upsert: vi.fn(async (_userId, source, externalId, createData, updateData) => {
      const existing = db.workouts.find(
        (row) => row.source === source && row.externalId === externalId
      )
      if (existing) return { record: Object.assign(existing, updateData), isNew: false }
      const record = { id: `workout-${db.workouts.length + 1}`, ...createData }
      db.workouts.push(record)
      return { record, isNew: true }
    })
  }
}))
vi.mock('../../../server/utils/repositories/workoutStreamRepository', () => ({
  workoutStreamRepository: {
    upsert: vi.fn(async (workoutId, data) => db.streams.set(workoutId, data))
  }
}))
vi.mock('../../../server/utils/calculate-workout-stress', () => ({
  calculateWorkoutStress: vi.fn(async () => ({ ctl: 0, atl: 0 }))
}))

const start = Date.parse('2026-06-01T06:00:00.000Z')
const at = (second: number) => new Date(start + second * 1000)

function fit(sessions: any[], records: any[]) {
  return {
    protocolVersion: 32,
    profileVersion: 2100,
    sessions,
    laps: [],
    records,
    events: [],
    device_infos: []
  } as any
}

const run = (payload: Record<string, unknown> = {}) =>
  (ingestFitFile as any).run({ userId: 'user-1', fitFileId: 'file-1', ...payload })

beforeEach(() => {
  vi.clearAllMocks()
  db.files = [{ id: 'file-1', filename: 'race.fit', fileData: Buffer.from('x'), workoutId: null }]
  db.workouts = []
  db.streams.clear()
})

describe('unreadable FIT files', () => {
  it('ends without an error and tells the uploader why', async () => {
    vi.mocked(parseFitFile).mockResolvedValue(fit([], []))

    const result = await run()

    expect(result).toEqual({
      success: false,
      filename: 'race.fit',
      message: expect.stringContaining('no readable activity data')
    })
    expect(createUserNotification).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ message: result.message })
    )
    expect(db.workouts).toEqual([])
  })

  it('treats a parser failure the same way', async () => {
    vi.mocked(parseFitFile).mockRejectedValue(new Error('Missing FIT in header'))
    vi.mocked(createUserNotification).mockRejectedValue(new Error('offline'))

    await expect(run()).resolves.toMatchObject({ success: false })
  })

  it('does not notify again for each Wahoo sync of the same file', async () => {
    vi.mocked(parseFitFile).mockResolvedValue(fit([], []))

    await expect(run({ source: 'wahoo' })).resolves.toMatchObject({ success: false })
    expect(createUserNotification).not.toHaveBeenCalled()
  })

  it('still throws when saving fails, so that the run is retried', async () => {
    vi.mocked(parseFitFile).mockResolvedValue(fit([{ start_time: at(0), sport: 'running' }], []))
    vi.mocked(prisma.fitFile.update).mockRejectedValueOnce(new Error('connection lost'))

    await expect(run()).rejects.toThrow('connection lost')
  })
})
