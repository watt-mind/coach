import { beforeEach, describe, expect, it, vi } from 'vitest'

import { prisma } from '../../../../../server/utils/db'
import { pbDetectionService } from '../../../../../server/utils/services/pbDetectionService'
import { workoutStreamRepository } from '../../../../../server/utils/repositories/workoutStreamRepository'

const db = vi.hoisted(() => ({
  records: [] as any[],
  workout: null as any
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    workout: { findUnique: vi.fn(async () => db.workout) },
    workoutStreamV2: {
      upsert: vi.fn(async ({ create }: any) => ({ ...create, workoutId: 'w1' }))
    },
    personalBest: {
      findMany: vi.fn(async ({ where }: any) =>
        db.records.filter((r) => !where.workoutId || r.workoutId === where.workoutId)
      ),
      deleteMany: vi.fn(async ({ where }: any) => {
        db.records = db.records.filter((r) => !where.type.in.includes(r.type))
      }),
      findUnique: vi.fn(async ({ where }: any) =>
        db.records.find((r) => r.type === where.userId_type.type)
      ),
      upsert: vi.fn(async ({ where, create, update }: any) => {
        const record = db.records.find((r) => r.type === where.userId_type.type)
        if (record) Object.assign(record, update)
        else db.records.push({ ...create })
      })
    },
    metricHistory: { create: vi.fn() },
    $executeRaw: vi.fn(),
    $transaction: vi.fn(async (fn: any) =>
      fn((await import('../../../../../server/utils/db')).prisma)
    )
  }
}))

const time = Array.from({ length: 61 }, (_, i) => i)
const save = () =>
  workoutStreamRepository.upsert('w1', { time, watts: time.map(() => 300), distance: [] })

describe('personal bests on ingestion', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    db.records = []
    db.workout = { userId: 'user-1', type: 'Ride', date: new Date('2024-05-01T08:00:00Z') }
  })

  it('records the efforts when the streams are saved, once', async () => {
    await save()
    await save()

    expect(db.records.map((r) => r.type)).toEqual(['POWER_5S', 'POWER_30S', 'POWER_1M'])
    expect(db.records[0]).toMatchObject({ value: 300, date: db.workout.date, workoutId: 'w1' })
    expect(prisma.metricHistory.create).toHaveBeenCalledTimes(3)
  })

  it('dates an equal effort from the older workout and leaves a better one alone', async () => {
    db.records = [
      { type: 'POWER_5S', value: 300, workoutId: 'new', date: new Date('2025-01-01') },
      { type: 'POWER_30S', value: 400, workoutId: 'new', date: new Date('2025-01-01') }
    ]

    await save()

    expect(db.records[0]).toMatchObject({ workoutId: 'w1', date: db.workout.date })
    expect(db.records[1]).toMatchObject({ workoutId: 'new', value: 400 })
  })

  it('keeps a better record that another import saved in the meantime', async () => {
    // The lock is granted once the other import is done.
    vi.mocked(prisma.$executeRaw as any).mockImplementationOnce(async () => {
      db.records.push({ type: 'POWER_5S', value: 900, workoutId: 'other', date: new Date() })
    })

    await save()

    expect(db.records[0]).toMatchObject({ workoutId: 'other', value: 900 })
    expect(db.records.map((r) => r.type)).toEqual(['POWER_5S', 'POWER_30S', 'POWER_1M'])
  })

  it('works a record out again that the workout no longer supports', async () => {
    db.records = [
      { type: 'POWER_5S', value: 900, workoutId: 'w1', date: new Date('2024-05-01') },
      { type: 'POWER_30S', value: 300, workoutId: 'w1', date: new Date('2024-05-01') }
    ]
    const rebuild = vi.spyOn(pbDetectionService, 'rebuildPBs').mockResolvedValue()

    await save()

    expect(rebuild).toHaveBeenCalledExactlyOnceWith('user-1', ['POWER_5S'])
    expect(db.records.map((r) => r.type)).toEqual(['POWER_30S', 'POWER_1M'])
    rebuild.mockRestore()
  })

  it('saves the streams when detection fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(prisma.workout.findUnique).mockRejectedValueOnce(new Error('connection lost'))

    await expect(save()).resolves.toMatchObject({ workoutId: 'w1' })
  })
})
