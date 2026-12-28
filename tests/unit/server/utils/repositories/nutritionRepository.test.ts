import { Prisma } from '@prisma/client'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  CONCURRENT_UPDATE_CONFLICT,
  nutritionRepository
} from '../../../../../server/utils/repositories/nutritionRepository'
import { prisma } from '../../../../../server/utils/db'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    $transaction: vi.fn(),
    nutrition: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      upsert: vi.fn()
    }
  }
}))

describe('nutritionRepository', () => {
  const userId = 'user-123'

  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('analysis of changed intake', () => {
    const snapshot = { id: 'n-1', updatedAt: new Date('2026-07-21T08:00:00Z') }
    const save = async (data: Prisma.NutritionUpdateInput, stored?: object) => {
      const update = vi.fn(async (_args: any) => ({}))
      vi.mocked(prisma.$transaction).mockImplementation((run: any) =>
        run({ nutrition: { update } })
      )
      await nutritionRepository.updateWithVersionCheck(
        snapshot.id,
        snapshot.updatedAt,
        data,
        undefined,
        stored
      )
      return update.mock.calls[0]![0].data
    }

    it('is cleared in the same write', async () => {
      await expect(save({ lunch: [] })).resolves.toMatchObject({
        aiAnalysisStatus: 'NOT_STARTED',
        aiAnalysis: null,
        overallScore: null
      })
    })

    it('stays when the write changes no intake', async () => {
      await expect(save({ notes: 'x' })).resolves.not.toHaveProperty('aiAnalysisStatus')
    })

    it('stays when an edit repeats the stored intake', async () => {
      const lunch = [{ id: 'item-1', calories: 200 }]
      await expect(save({ lunch }, { lunch })).resolves.not.toHaveProperty('aiAnalysisStatus')
      await expect(save({ lunch }, { lunch: [] })).resolves.toHaveProperty(
        'aiAnalysisStatus',
        'NOT_STARTED'
      )
    })

    it.each([
      ['protein', 100, 100.5, true],
      ['protein', 100, 100.00000001, false],
      ['calories', 2000, 2000.4, false],
      ['calories', 2000, 2001, true]
    ])(
      'knows what the column rounds: %s from %d to %d (CW-1521)',
      async (field, from, to, isNew) => {
        const data = await save({ [field]: to }, { [field]: from })
        expect('aiAnalysisStatus' in data).toBe(isNew)
      }
    )

    it('is cleared by a merged upload too', async () => {
      vi.mocked(prisma.nutrition.update).mockResolvedValue({} as any)
      await nutritionRepository.saveWithVersionCheck(
        userId,
        new Date('2026-07-21T00:00:00Z'),
        snapshot,
        { calories: 500 },
        'manual'
      )
      expect(vi.mocked(prisma.nutrition.update).mock.calls[0]![0].data).toMatchObject({
        aiAnalysisStatus: 'NOT_STARTED'
      })
    })
  })

  describe('analysis of a day with new goals', () => {
    const date = new Date('2026-07-21')
    const analyzed = {
      id: 'n-1',
      updatedAt: new Date('2026-07-21T08:00:00Z'),
      calories: 1900,
      caloriesGoal: 2000,
      proteinGoal: 150.4,
      aiAnalysisStatus: 'COMPLETED',
      aiAnalyzedAt: new Date('2026-07-21T07:00:00Z')
    }
    const save = async (data: Prisma.NutritionUncheckedUpdateInput, stored = {}) => {
      vi.mocked(prisma.nutrition.update).mockResolvedValue({} as any)
      const read = { ...analyzed, ...stored }
      await nutritionRepository.saveWithVersionCheck(userId, date, read, data, 'yazio')
      return vi.mocked(prisma.nutrition.update).mock.lastCall![0].data
    }

    it.each(['COMPLETED', 'PROCESSING'])('is outdated in the same write: %s', async (status) => {
      await expect(
        save({ calories: 1900, caloriesGoal: 2600 }, { aiAnalysisStatus: status })
      ).resolves.toMatchObject({
        caloriesGoal: 2600,
        aiAnalysisStatus: 'OUTDATED',
        aiAnalysis: null,
        adherenceScore: null
      })
    })

    it('leaves the status of a waiting analysis and clears the earlier one', async () => {
      const data = await save({ caloriesGoal: 2600 }, { aiAnalysisStatus: 'PENDING' })
      expect(data).toMatchObject({ aiAnalysis: null, adherenceScore: null })
      expect(data).not.toHaveProperty('aiAnalysisStatus')
    })

    it('counts as not started when the food changed too', async () => {
      await expect(save({ calories: 900, caloriesGoal: 2600 })).resolves.toMatchObject({
        aiAnalysisStatus: 'NOT_STARTED'
      })
    })

    it.each([
      ['the same goals', { caloriesGoal: 2000, proteinGoal: 150.4 }],
      ['rounded goals', { caloriesGoal: 2000.7, proteinGoal: 150.6 }],
      ['no goals', { caloriesGoal: undefined }]
    ])('stays with %s', async (_name, goals) => {
      expect(await save(goals)).not.toHaveProperty('aiAnalysis')
    })
  })

  it('keeps the analysis when an upload repeats the stored intake', async () => {
    vi.mocked(prisma.nutrition.update).mockResolvedValue({} as any)
    const stored = {
      id: 'n-1',
      updatedAt: new Date('2026-07-21T08:00:00Z'),
      calories: 500,
      lunch: [{ id: 'a', calories: 500.4 }],
      dinner: null
    }
    const save = (data: Prisma.NutritionUncheckedUpdateInput) =>
      nutritionRepository.saveWithVersionCheck(userId, new Date('2026-07-21'), stored, data)
    const written = () => vi.mocked(prisma.nutrition.update).mock.lastCall![0].data

    await save({
      calories: 500.4,
      lunch: [{ calories: 500.4, id: 'a', brand: undefined }],
      dinner: null as any
    })
    expect(written()).not.toHaveProperty('aiAnalysisStatus')

    // Imports write a name now that earlier ones kept as the product name only
    Object.assign(stored, { lunch: [{ id: 'a', product_name: 'Rice' }] })
    await save({ lunch: [{ id: 'a', name: 'Rice', product_name: 'Rice' }] })
    expect(written()).not.toHaveProperty('aiAnalysisStatus')
    await save({ lunch: [{ id: 'a', name: 'Stew', product_name: 'Stew' }] })
    expect(written()).toMatchObject({ aiAnalysisStatus: 'NOT_STARTED' })

    await save({ lunch: [{ id: 'a', calories: 300 }] })
    expect(written()).toMatchObject({ aiAnalysisStatus: 'NOT_STARTED' })
  })

  describe('getPendingAnalysis', () => {
    it('includes QUOTA_EXCEEDED alongside the other pending statuses so rate-limited records are re-processed', async () => {
      vi.mocked(prisma.nutrition.findMany).mockResolvedValue([])

      await nutritionRepository.getPendingAnalysis(userId)

      expect(prisma.nutrition.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            userId,
            OR: expect.arrayContaining([
              { aiAnalysisStatus: null },
              { aiAnalysisStatus: 'NOT_STARTED' },
              { aiAnalysisStatus: 'PENDING' },
              { aiAnalysisStatus: 'FAILED' },
              { aiAnalysisStatus: 'QUOTA_EXCEEDED' }
            ])
          })
        })
      )
    })

    it('offers a day skipped as empty again, so that later notes count', async () => {
      vi.mocked(prisma.nutrition.findMany).mockResolvedValue([])

      await nutritionRepository.getPendingAnalysis(userId)

      const where: any = vi.mocked(prisma.nutrition.findMany).mock.calls.at(-1)![0]!.where
      expect(where.OR).toContainEqual({ aiAnalysisStatus: 'SKIPPED_EMPTY' })
    })

    it('scopes to an end date when provided', async () => {
      vi.mocked(prisma.nutrition.findMany).mockResolvedValue([])
      const endDate = new Date('2026-01-01')

      await nutritionRepository.getPendingAnalysis(userId, endDate)

      expect(prisma.nutrition.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            userId,
            date: { lte: endDate }
          })
        })
      )
    })
  })
  it.each([0, 1000])(
    'rejects a stale upload after a committed edit with the clock %i ms behind the snapshot',
    async (clockLag) => {
      const timestamp = new Date('2026-07-21T12:00:00.000Z')
      vi.spyOn(Date, 'now').mockReturnValue(timestamp.getTime() - clockLag)
      let row = {
        id: 'n1',
        userId,
        date: new Date('2026-07-21'),
        updatedAt: timestamp,
        breakfast: [{ id: 'existing', calories: 100 }],
        calories: 100
      }
      // Model Prisma's conditional update and @updatedAt fallback, not scripted conflicts.
      vi.mocked(prisma.nutrition.update).mockImplementation((async ({ where, data }: any) => {
        if (where.updatedAt.getTime() !== row.updatedAt.getTime()) {
          throw new Prisma.PrismaClientKnownRequestError('stale', {
            code: 'P2025',
            clientVersion: '7'
          })
        }
        row = { ...row, ...data, updatedAt: data.updatedAt ?? new Date(Date.now()) }
        return structuredClone(row) as any
      }) as any)
      vi.mocked(prisma.$transaction).mockImplementation(async (callback: any) => callback(prisma))
      const stale = structuredClone(row)
      const edited = await nutritionRepository.updateWithVersionCheck(row.id, stale.updatedAt, {
        breakfast: [{ id: 'existing', calories: 200 }],
        calories: 200,
        // Callers cannot accidentally retain or roll back the token.
        updatedAt: timestamp
      })
      expect(edited).not.toBe(CONCURRENT_UPDATE_CONFLICT)
      expect(prisma.$transaction).toHaveBeenCalledTimes(1)
      const committed = { ...row }
      expect(
        await nutritionRepository.saveWithVersionCheck(
          userId,
          row.date,
          stale,
          {
            breakfast: [...stale.breakfast, { id: 'upload', calories: 50 }],
            calories: 150
          },
          'oauth:app'
        )
      ).toBe(CONCURRENT_UPDATE_CONFLICT)
      expect(row).toEqual(committed)
      expect(
        await nutritionRepository.updateWithVersionCheck(row.id, stale.updatedAt, {
          calories: 999
        })
      ).toBe(CONCURRENT_UPDATE_CONFLICT)
      const fresh = structuredClone(row)
      await nutritionRepository.saveWithVersionCheck(
        userId,
        row.date,
        fresh,
        {
          breakfast: [...fresh.breakfast, { id: 'upload', calories: 50 }],
          calories: 250
        },
        'oauth:app'
      )
      expect(row.breakfast).toEqual([
        { id: 'existing', calories: 200 },
        { id: 'upload', calories: 50 }
      ])
      expect(row.calories).toBe(250)
      expect(row.updatedAt.getTime()).toBeGreaterThan(fresh.updatedAt.getTime())
    }
  )

  describe('saveWithVersionCheck', () => {
    const date = new Date('2026-07-21')
    const snapshot = { id: 'n1', updatedAt: new Date('2026-07-21') }
    const data = { breakfast: [{ id: 'food', calories: 100 }], calories: 100 }
    const error = (code: string) =>
      new Prisma.PrismaClientKnownRequestError('race', { code, clientVersion: '7' })

    it('atomically guards user, day and version and advances the token', async () => {
      vi.mocked(prisma.nutrition.update).mockResolvedValue({ id: 'n1' } as any)
      expect(
        await nutritionRepository.saveWithVersionCheck(userId, date, snapshot, data, 'oauth:app')
      ).toEqual({ id: 'n1' })
      const args = vi.mocked(prisma.nutrition.update).mock.calls[0]![0]
      expect(args.where).toEqual({ id: 'n1', userId, date, updatedAt: snapshot.updatedAt })
      expect(args.data).toMatchObject({ ...data, sourcePrecedence: 'oauth:app' })
      expect((args.data.updatedAt as Date).getTime()).toBeGreaterThan(snapshot.updatedAt.getTime())
      expect(prisma.nutrition.upsert).not.toHaveBeenCalled()
    })

    it('creates only, leaving unique-key arbitration to the database', async () => {
      vi.mocked(prisma.nutrition.create).mockResolvedValue({ id: 'n1' } as any)
      await nutritionRepository.saveWithVersionCheck(userId, date, null, data, 'manual')
      expect(prisma.nutrition.create).toHaveBeenCalledWith({
        data: { ...data, userId, date, sourcePrecedence: 'manual' }
      })
      expect(prisma.nutrition.update).not.toHaveBeenCalled()
    })

    it('translates a stale update or concurrent creation into a conflict', async () => {
      vi.mocked(prisma.nutrition.update).mockRejectedValueOnce(error('P2025'))
      vi.mocked(prisma.nutrition.create).mockRejectedValueOnce(error('P2002'))
      expect(
        await nutritionRepository.saveWithVersionCheck(userId, date, snapshot, data, 'manual')
      ).toBe(CONCURRENT_UPDATE_CONFLICT)
      expect(
        await nutritionRepository.saveWithVersionCheck(userId, date, null, data, 'manual')
      ).toBe(CONCURRENT_UPDATE_CONFLICT)
    })

    it('propagates unrelated database errors', async () => {
      const failure = error('P1001')
      vi.mocked(prisma.nutrition.update).mockRejectedValueOnce(failure)
      await expect(
        nutritionRepository.saveWithVersionCheck(userId, date, snapshot, data, 'manual')
      ).rejects.toBe(failure)
    })

    it('keeps unguarded upsert semantics for unrelated callers', async () => {
      vi.mocked(prisma.nutrition.findUnique).mockResolvedValue(null)
      vi.mocked(prisma.nutrition.upsert).mockResolvedValue({ id: 'n1' } as any)
      const result = await nutritionRepository.upsert(
        userId,
        date,
        { userId, date, ...data },
        data,
        'provider'
      )
      expect(result).toEqual({ record: { id: 'n1' }, isNew: true })
      expect(prisma.nutrition.upsert).toHaveBeenCalledWith({
        where: { userId_date: { userId, date } },
        create: { userId, date, ...data, sourcePrecedence: 'provider' },
        update: { ...data, sourcePrecedence: 'provider' }
      })
    })
  })
})
