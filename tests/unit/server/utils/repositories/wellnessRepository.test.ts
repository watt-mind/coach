import { describe, it, expect, vi, beforeEach } from 'vitest'
import { wellnessRepository } from '../../../../../server/utils/repositories/wellnessRepository'
import { formatReadiness } from '../../../../../shared/readiness'
import { prisma } from '../../../../../server/utils/db'
import { Prisma } from '@prisma/client'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    integration: { findUnique: vi.fn() },
    wellness: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
      count: vi.fn()
    }
  }
}))

describe('wellnessRepository', () => {
  const userId = 'user-123'
  const date = new Date('2024-01-31T00:00:00Z')

  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('upsert', () => {
    it('should create initial history when no existing record found', async () => {
      vi.mocked(prisma.wellness.findUnique).mockResolvedValue(null)

      const createData = { userId, date, restingHr: 60 }
      const updateData = { restingHr: 60 }

      await wellnessRepository.upsert(
        userId,
        date,
        createData as any,
        updateData as any,
        'intervals'
      )

      expect(prisma.wellness.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            history: expect.arrayContaining([
              expect.objectContaining({
                source: 'intervals',
                changes: 'created'
              })
            ])
          })
        })
      )
    })

    it('checks the row again when another write got in between', async () => {
      const row = { id: '1', userId, date, updatedAt: date, mood: 4, history: [] }
      vi.mocked(prisma.wellness.findUnique)
        .mockResolvedValueOnce(row as any)
        .mockResolvedValueOnce({ ...row, mood: 8 } as any)
      vi.mocked(prisma.wellness.update).mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('gone', { code: 'P2025', clientVersion: 'x' })
      )
      const assertCurrent = (existing: any) => {
        if (existing.mood !== 4) throw new Error('changed')
      }
      await expect(
        wellnessRepository.upsert(userId, date, { userId, date, mood: 6 }, { mood: 6 }, 'manual', {
          assertCurrent
        })
      ).rejects.toThrow('changed')
      expect(prisma.wellness.update).toHaveBeenCalledOnce()
    })

    it('tells whether a value the coach reads changed (CW-1349)', async () => {
      const row = { id: '1', userId, date, updatedAt: date, hrv: null, ctl: 50, history: [] }
      vi.mocked(prisma.wellness.findUnique).mockResolvedValue(row as any)
      const save = async (data: any) =>
        (await wellnessRepository.upsert(userId, date, data, data, 'intervals')).isChanged

      expect(await save({ ctl: 51, rawJson: { ctl: 51 } })).toBe(false)
      expect(await save({ ctl: 51, hrv: 60 })).toBe(true)
    })

    it('clears the analysis for a synced illness tag without asking for a new one', async () => {
      const row = { id: 'w1', userId, date, hrv: 60, history: [], updatedAt: new Date() }
      vi.mocked(prisma.wellness.findUnique).mockResolvedValue(row as any)
      vi.mocked(prisma.wellness.update).mockClear()

      const data = { userId, date, tags: 'Sick' }
      const { isChanged } = await wellnessRepository.upsert(userId, date, data, data, 'intervals')

      expect(vi.mocked(prisma.wellness.update).mock.calls[0]![0].data).toMatchObject({
        aiAnalysisStatus: 'NOT_STARTED'
      })
      expect(isChanged).toBe(false)
    })

    it('keeps the analysis of a sick day when providers replace the comment and order of tags', async () => {
      const row = {
        id: 'w1',
        userId,
        date,
        hrv: 60,
        tags: 'Sick, Travel',
        comments: 'A cold',
        history: [],
        updatedAt: new Date()
      }
      vi.mocked(prisma.wellness.findUnique).mockResolvedValue(row as any)
      const save = async (source: string, data: any) => {
        vi.mocked(prisma.wellness.update).mockClear()
        await wellnessRepository.upsert(userId, date, data, data, source)
        return vi.mocked(prisma.wellness.update).mock.calls[0]![0].data
      }

      const comments = 'Ultrahuman: 8000 steps'
      expect(await save('ultrahuman', { comments })).not.toHaveProperty('aiAnalysisStatus')
      expect(await save('intervals', { tags: 'Travel, Sick' })).not.toHaveProperty(
        'aiAnalysisStatus'
      )
      expect(await save('manual', { comments: 'Fever' })).toHaveProperty('aiAnalysisStatus')
    })

    it('clears the analysis when the same number is read on the other scale (CW-1361)', async () => {
      const row = {
        id: '1',
        userId,
        date,
        updatedAt: date,
        readiness: 7,
        lastSource: 'garmin',
        history: [{ source: 'garmin', changes: 'created' }],
        aiAnalysisStatus: 'COMPLETED'
      }
      vi.mocked(prisma.wellness.findUnique).mockResolvedValue(row as any)
      const save = async (source: string) => {
        vi.mocked(prisma.wellness.update).mockClear()
        await wellnessRepository.upsert(
          userId,
          date,
          { userId, date, readiness: 7 } as any,
          { readiness: 7 },
          source
        )
        return vi.mocked(prisma.wellness.update).mock.calls[0]![0].data
      }

      expect((await save('manual')).aiAnalysisStatus).toBe('NOT_STARTED')
      expect((await save('garmin')).aiAnalysisStatus).toBeUndefined()
    })

    it('keeps the analysis when another provider only changes a field it does not read (CW-1361)', async () => {
      const row = {
        id: '1',
        userId,
        date,
        updatedAt: date,
        stress: 5,
        ctl: 50,
        lastSource: 'manual',
        history: [{ source: 'manual', changes: 'created', changedFields: ['stress'] }],
        aiAnalysisStatus: 'COMPLETED'
      }
      vi.mocked(prisma.wellness.findUnique).mockResolvedValue(row as any)
      const update = { ctl: 51, rawJson: { id: '2024-01-31' } }

      await wellnessRepository.upsert(userId, date, update as any, update, 'intervals')

      const { data } = vi.mocked(prisma.wellness.update).mock.calls[0]![0]
      expect(data).toMatchObject({ ctl: 51, lastSource: 'intervals' })
      expect(data).not.toHaveProperty('aiAnalysisStatus')
    })

    it('records a readiness the athlete enters over the same device score', async () => {
      const row = {
        id: '1',
        userId,
        date,
        updatedAt: date,
        readiness: 7,
        lastSource: 'garmin',
        history: [{ source: 'garmin', changes: 'created' }]
      }
      vi.mocked(prisma.wellness.findUnique).mockResolvedValue(row as any)
      const save = async (source: string) => {
        vi.mocked(prisma.wellness.update).mockClear()
        await wellnessRepository.upsert(
          userId,
          date,
          { readiness: 7 } as any,
          { readiness: 7 },
          source
        )
        return vi.mocked(prisma.wellness.update).mock.calls[0]![0].data as any
      }

      expect(formatReadiness(7, await save('manual'))).toBe('7%')
      expect((await save('garmin')).history).toBeUndefined()
    })

    it('should append changes to history when updating', async () => {
      vi.mocked(prisma.wellness.findUnique).mockResolvedValue({
        id: '1',
        userId,
        date,
        updatedAt: date,
        restingHr: 60,
        history: [
          { timestamp: '2024-01-30T00:00:00.000Z', source: 'intervals', changes: 'created' }
        ]
      } as any)

      const createData = { userId, date, restingHr: 65 }
      const updateData = { restingHr: 65 } // Changed from 60

      await wellnessRepository.upsert(userId, date, createData as any, updateData as any, 'oura')

      expect(prisma.wellness.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            history: expect.arrayContaining([
              expect.objectContaining({ source: 'intervals', changes: 'created' }),
              expect.objectContaining({
                source: 'oura',
                changes: {
                  restingHr: { old: 60, new: 65 }
                }
              })
            ])
          })
        })
      )
    })

    it('should NOT update history if no changes detected', async () => {
      vi.mocked(prisma.wellness.findUnique).mockResolvedValue({
        id: '1',
        userId,
        date,
        updatedAt: date,
        restingHr: 60,
        history: []
      } as any)

      const updateData = { restingHr: 60 } // Same value

      await wellnessRepository.upsert(userId, date, {} as any, updateData as any, 'polar')

      // Update payload should NOT contain 'history'
      const { data } = vi.mocked(prisma.wellness.update).mock.calls[0]![0]
      expect(data).not.toHaveProperty('history')
    })

    it('should NOT record a history entry when the only repeated field is an unchanged date', async () => {
      vi.mocked(prisma.wellness.findUnique).mockResolvedValue({
        id: '1',
        userId,
        date,
        updatedAt: date,
        history: []
      } as any)

      await wellnessRepository.upsert(
        userId,
        date,
        { userId, date } as any,
        { date: new Date('2024-01-31T00:00:00Z') } as any,
        'intervals'
      )

      const { data } = vi.mocked(prisma.wellness.update).mock.calls[0]![0]
      expect(data).not.toHaveProperty('history')
    })

    it('should normalize vo2Max to vo2max before calling Prisma', async () => {
      vi.mocked(prisma.wellness.findUnique).mockResolvedValue(null)

      await wellnessRepository.upsert(
        userId,
        date,
        { userId, date, vo2Max: 54.2 } as any,
        { vo2Max: 54.2 } as any,
        'garmin'
      )

      const { data } = vi.mocked(prisma.wellness.create).mock.calls[0]![0]
      expect(data).toHaveProperty('vo2max', 54.2)
      expect(data).not.toHaveProperty('vo2Max')
    })

    it('should normalize fractional spO2 values to percentages before calling Prisma', async () => {
      vi.mocked(prisma.wellness.findUnique).mockResolvedValue(null)

      await wellnessRepository.upsert(
        userId,
        date,
        { userId, date, spO2: 1 } as any,
        { spO2: 0.976 } as any,
        'apple_health'
      )

      expect(vi.mocked(prisma.wellness.create).mock.calls[0]![0].data).toHaveProperty('spO2', 100)
    })

    it('should keep a value that the source never had (CW-1188)', async () => {
      vi.mocked(prisma.wellness.findUnique).mockResolvedValue({
        id: '1',
        userId,
        date,
        updatedAt: date,
        mood: 8,
        rawJson: { restingHR: 50, mood: null },
        history: []
      } as any)

      await wellnessRepository.upsert(
        userId,
        date,
        { userId, date, mood: null } as any,
        { mood: null } as any,
        'intervals',
        { clearFields: ['mood'] }
      )

      expect(vi.mocked(prisma.wellness.update).mock.lastCall![0].data).toEqual({
        updatedAt: expect.any(Date)
      })
    })

    it('should clear explicitly configured nullable fields when the source sends them blank', async () => {
      vi.mocked(prisma.wellness.findUnique).mockResolvedValue({
        id: '1',
        userId,
        date,
        updatedAt: date,
        stress: 10,
        fatigue: 7,
        rawJson: { stress: 4, fatigue: 3 },
        history: []
      } as any)

      await wellnessRepository.upsert(
        userId,
        date,
        { userId, date, stress: null, fatigue: null } as any,
        { stress: null, fatigue: null } as any,
        'intervals',
        { clearFields: ['stress', 'fatigue'] }
      )

      expect(prisma.wellness.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            stress: null,
            fatigue: null,
            history: expect.arrayContaining([
              expect.objectContaining({
                source: 'intervals',
                changes: {
                  stress: { old: 10, new: null },
                  fatigue: { old: 7, new: null }
                }
              })
            ])
          })
        })
      )
    })

    it('should replace rawJson when configured for full-snapshot providers', async () => {
      vi.mocked(prisma.wellness.findUnique).mockResolvedValue({
        id: '1',
        userId,
        date,
        updatedAt: date,
        rawJson: {
          stress: 4,
          fatigue: 2,
          readiness: 83
        },
        history: []
      } as any)

      await wellnessRepository.upsert(
        userId,
        date,
        { userId, date, rawJson: { readiness: 81 } } as any,
        { rawJson: { readiness: 81 } } as any,
        'intervals',
        { replaceRawJson: true }
      )

      expect(prisma.wellness.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            rawJson: {
              readiness: 81
            }
          })
        })
      )
    })
  })

  it.each([
    ['a changed analysis input', { restingHr: 70 }, 'NOT_STARTED'],
    ['the same input again', { restingHr: 60 }, undefined]
  ])('resets stored analysis only for %s', async (_label, update, status) => {
    vi.mocked(prisma.wellness.findUnique).mockResolvedValue({
      id: '1',
      userId,
      date,
      updatedAt: date,
      restingHr: 60,
      aiAnalysisStatus: 'COMPLETED',
      history: []
    } as any)

    await wellnessRepository.upsert(userId, date, update as any, update as any, 'oura')

    const call: any = vi.mocked(prisma.wellness.update).mock.calls[0]![0]
    expect(call.data.aiAnalysisStatus).toBe(status)
  })

  describe('values the athlete corrected', () => {
    const existing = {
      id: '1',
      userId,
      date,
      updatedAt: date,
      sleepSecs: 28800,
      sleepHours: 8,
      restingHr: 50,
      history: [{ source: 'manual_edit', changedFields: ['sleepHours'] }]
    }
    const written = () => vi.mocked(prisma.wellness.update).mock.calls[0]![0].data as any
    const sync = (source: string) =>
      wellnessRepository.upsert(
        userId,
        date,
        {} as any,
        { sleepSecs: 25200, sleepHours: 7, restingHr: 52 } as any,
        source
      )

    beforeEach(() => {
      vi.mocked(prisma.wellness.findUnique).mockResolvedValue(existing as any)
    })

    it('stay through a provider sync, which still updates the others', async () => {
      await sync('oura')

      expect(written().restingHr).toBe(52)
      expect(written()).not.toHaveProperty('sleepHours')
      expect(written()).not.toHaveProperty('sleepSecs')
    })

    it('can be changed by the athlete again', async () => {
      await sync('manual')

      expect(written().sleepHours).toBe(7)
    })
  })

  describe('with stored rows', () => {
    const HOUR = 3600
    let row: any

    const failure = (code: string) =>
      new Prisma.PrismaClientKnownRequestError('failed', { code, clientVersion: 'test' })
    const save = (source: string, data: Record<string, unknown>, options = {}) =>
      wellnessRepository.upsert(
        userId,
        date,
        { userId, date, ...data } as any,
        data as any,
        source,
        options
      )
    const sleep = (hours: number, details: Record<string, unknown> = {}) => ({
      sleepSecs: hours * HOUR,
      sleepHours: hours,
      ...details
    })
    const oura = sleep(8, {
      sleepScore: 86,
      sleepDeepSecs: 2 * HOUR,
      sleepRemSecs: 2 * HOUR,
      sleepLightSecs: 4 * HOUR
    })

    beforeEach(() => {
      row = null
      vi.mocked(prisma.wellness.findUnique).mockImplementation((async () => row) as any)
      vi.mocked(prisma.wellness.create).mockImplementation((async ({ data }: any) => {
        if (row) throw failure('P2002')
        row = { id: '1', updatedAt: new Date(), ...data }
        return row
      }) as any)
      vi.mocked(prisma.wellness.update).mockImplementation((async ({ where, data }: any) => {
        if (row?.updatedAt.getTime() !== where.updatedAt.getTime()) throw failure('P2025')
        row = { ...row, ...data }
        return row
      }) as any)
    })

    it('keeps only the sleep owner’s raw details while importing other metrics', async () => {
      await save('garmin', sleep(8, { rawJson: { deepSleepDurationInSeconds: 7200 } }))
      await save('whoop', sleep(5, { rawJson: { sleep: { id: 5 }, recovery: { id: 1 } }, hrv: 51 }))
      await save('fitbit', sleep(7, { rawJson: { sleepLog: { id: 7 }, weightLog: {} } }))
      expect(row.sleepHours).toBe(8)
      expect(row.hrv).toBe(51)
      expect(row.rawJson).toEqual({
        deepSleepDurationInSeconds: 7200,
        recovery: { id: 1 },
        weightLog: {}
      })
    })

    it('keeps WHOOP sleep through a competing Garmin night and a recovery-only update', async () => {
      await save('whoop', sleep(5, { rawJson: { sleep: { id: 5 } } }))
      await save('garmin', sleep(8, { rawJson: { deepSleepDurationInSeconds: 7200 } }))
      await save('whoop', { rawJson: { sleep: null, recovery: { id: 2 } } })
      expect(row.rawJson).toEqual({ sleep: { id: 5 }, recovery: { id: 2 } })
    })

    it('keeps the previous detailed samples through an empty Garmin series', async () => {
      await save('garmin', {
        recoveryScore: 90,
        rawJson: { timeOffsetBodyBatteryValues: { 0: 90 } }
      })
      await save('garmin', { recoveryScore: 15, rawJson: { timeOffsetBodyBatteryValues: {} } })
      expect(row.recoveryScore).toBe(90)
      expect(row.rawJson.timeOffsetBodyBatteryValues).toEqual({ 0: 90 })
    })
    it('keeps detailed Garmin recovery through daily replays and respects edits', async () => {
      const daily = { recoveryScore: 15, rawJson: { bodyBatteryChargedValue: 10 } }
      const details = {
        recoveryScore: 90,
        rawJson: { timeOffsetBodyBatteryValues: { 0: 45, 3600: 90 } }
      }
      await save('garmin', daily)
      await save('garmin', details)
      await save('intervals', { hrv: 55, rawJson: { hrv: 55 } }, { replaceRawJson: true })
      await save('garmin', daily)
      expect(row.recoveryScore).toBe(90)
      await save('manual_edit', { recoveryScore: 77 })
      await save('garmin', details)
      expect(row.recoveryScore).toBe(77)
    })

    it('changes 8% to 8/10 when Garmin matches a low HRV4Training value', async () => {
      vi.mocked(prisma.integration.findUnique).mockResolvedValueOnce({
        settings: { readinessScale: 'HRV4TRAINING' }
      } as any)
      await save('intervals', { readiness: 8 }, { readinessScale: 'HRV4TRAINING' })
      row.aiAnalysisStatus = 'COMPLETED'
      const result = await save('garmin', { readiness: 8 })
      expect(formatReadiness(row.readiness, { ...row, readinessScale: 'HRV4TRAINING' })).toBe(
        '8/10'
      )
      expect(row.aiAnalysisStatus).toBe('NOT_STARTED')
      expect(result.isChanged).toBe(true)
      expect(prisma.integration.findUnique).toHaveBeenCalledTimes(1)
    })
    it('skips readiness lookups for known scales, changing or unambiguous scores and other metrics', async () => {
      await save('intervals', { readiness: 81 })
      await save('healthkit', { readiness: 81 })
      await save('garmin', { readiness: 9 })
      await save('intervals', { readiness: 9 }, { readinessScale: 'HRV4TRAINING' })
      await save('garmin', { hrv: 55 })
      expect(prisma.integration.findUnique).not.toHaveBeenCalled()
    })
    it('recognizes a low HRV4Training percentage matching the previous device score', async () => {
      await save('oura', { readiness: 7 })
      await save('intervals', { readiness: 7 }, { readinessScale: 'HRV4TRAINING' })
      expect(formatReadiness(row.readiness, { ...row, readinessScale: 'HRV4TRAINING' })).toBe('7%')
    })
    it('records a change of readiness units in either direction', async () => {
      await save('oura', { readiness: 7 })
      await save('healthkit', { readiness: 7, steps: 512 })
      expect(formatReadiness(row.readiness, row)).toBe('7%')
      await save('garmin', { readiness: 7 })
      expect(formatReadiness(row.readiness, row)).toBe('7/10')
    })

    it('ignores a stale Intervals revision from a webhook or a sync', async () => {
      const snapshot = (hrv: number, hour: string) => ({
        hrv,
        rawJson: { updated: '2026-03-29T' + hour + ':00:00Z' }
      })
      await save('intervals', snapshot(65, '12'))
      const late = await save('intervals', snapshot(48, '07'))
      expect(late).toMatchObject({ record: { hrv: 65 }, stale: true })
      expect(row.hrv).toBe(65)
      await save('intervals', { hrv: 55 })
      expect(row.hrv).toBe(55)
    })

    it('leaves out half a blood pressure reading that does not fit the entered half', async () => {
      await save('manual', { systolic: 105 })
      await save('healthkit', { systolic: 145, diastolic: 110 })
      expect(row).toMatchObject({ systolic: 105 })
      expect(row.diastolic ?? null).toBeNull()
      expect(row.history).toHaveLength(1)
      await save('healthkit', { systolic: 145, diastolic: 80 })
      expect(row).toMatchObject({ systolic: 105, diastolic: 80 })
    })
    it('refuses an entered half that no longer fits the stored one', async () => {
      vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
      await save('manual', { diastolic: 90 })
      await expect(
        save('manual', { systolic: 85 }, { rejectImpossible: true })
      ).rejects.toMatchObject({ statusCode: 400 })
      expect(row.systolic ?? null).toBeNull()
    })

    it('does not create a night from an empty upload', async () => {
      await save('health_connect', sleep(0, { hrv: 55 }))
      expect(row.sleepSecs ?? null).toBeNull()
      expect(row.hrv).toBe(55)
    })
    it('clears both durations on a seconds-only retraction', async () => {
      await save('healthkit', oura)
      await save('healthkit', { sleepSecs: 0 })
      expect(row).toMatchObject({ sleepSecs: 0, sleepHours: 0, sleepScore: null })
    })
    it('ignores a zero night from another device', async () => {
      await save('intervals', sleep(7.5, { sleepScore: 83 }))
      await save('fitbit', sleep(0, { sleepDeepSecs: 0 }))
      expect(row).toMatchObject({ sleepSecs: 27000, sleepScore: 83 })
    })
    it('accepts a measured night after an empty Fitbit night', async () => {
      await save('fitbit', sleep(7))
      await save('fitbit', sleep(0))
      await save('garmin', sleep(7.5, { sleepScore: 86 }))
      expect(row).toMatchObject({ sleepSecs: 27000, sleepScore: 86 })
    })

    it('drops stale stage and score details when sleep is corrected to zero', async () => {
      await save('healthkit', oura)
      await save('healthkit', sleep(0))
      expect(row.sleepScore).toBeNull()
      expect(row.sleepDeepSecs).toBeNull()
    })

    it('does not rewrite an unchanged Intervals snapshot but retains raw corrections', async () => {
      const sync = (updated: string) =>
        save('intervals', { hrv: 61, rawJson: { hrv: 61, updated } }, { replaceRawJson: true })
      await sync('2026-03-29T10:00Z')
      const first = row.updatedAt
      await sync('2026-03-29T10:00Z')
      expect(row.updatedAt).toEqual(first)
      await sync('2026-03-29T11:00Z')
      expect(row.rawJson.updated).toBe('2026-03-29T11:00Z')
    })

    it('reuses the Polar night read and rechecks it if a sleep report arrives', async () => {
      await save('polar', { sleepScore: 75, rawJson: { sleep_charge_status: 'OK' } })
      const initialRecord = row
      await save('polar', { sleepScore: 81, rawJson: { sleep_score: 81 } })
      vi.mocked(prisma.wellness.findUnique).mockClear()
      await save(
        'polar',
        { sleepScore: 30, rawJson: { sleep_charge_status: 'POOR' } },
        { initialRecord }
      )
      expect(row.sleepScore).toBe(81)
      expect(prisma.wellness.findUnique).toHaveBeenCalledTimes(1)
      await save('polar', { hrv: 62 }, { initialRecord: row })
      expect(prisma.wellness.findUnique).toHaveBeenCalledTimes(1)
    })

    describe('concurrent writes', () => {
      it('keeps a correction made while an import runs, and its history', async () => {
        await save('garmin', { weight: 70 })

        await Promise.all([save('manual', { weight: 72 }), save('garmin', { weight: 74 })])

        expect(row.weight).toBe(72)
        expect(row.history.map((entry: any) => entry.source)).toContain('manual')
      })

      it('merges two first writes of a day', async () => {
        const results = await Promise.all([
          save('garmin', { restingHr: 50, rawJson: { a: 1 } }),
          save('withings', { weight: 70, rawJson: { withings: {} } })
        ])

        expect(row).toMatchObject({ restingHr: 50, weight: 70, rawJson: { a: 1, withings: {} } })
        expect(results.map(({ isNew }) => isNew)).toEqual([true, false])
      })

      it('gets through while other writers of the day are busy', async () => {
        await save('garmin', { weight: 70 })
        for (let write = 0; write < 6; write++) {
          vi.mocked(prisma.wellness.update).mockRejectedValueOnce(failure('P2025'))
        }

        await save('garmin', { weight: 71 })
        expect(row.weight).toBe(71)
      })

      it('gives up when the row keeps changing', async () => {
        await save('garmin', { weight: 70 })
        vi.mocked(prisma.wellness.update).mockRejectedValue(failure('P2025'))

        await expect(save('garmin', { weight: 71 })).rejects.toMatchObject({ code: 'P2025' })
      })
    })

    describe('one night from one source', () => {
      it('accepts and updates an Intervals rating without changing the Garmin night', async () => {
        await save('garmin', sleep(8, { sleepScore: 90 }))
        await save('intervals', { sleepQuality: 8 })
        expect(row.sleepQuality).toBe(8)
        await save('intervals', { sleepQuality: 4 })
        expect(row).toMatchObject({ sleepQuality: 4, sleepScore: 90, sleepHours: 8 })
      })

      it('preserves the Intervals rating through a device takeover and subsequent corrections', async () => {
        await save('intervals', sleep(7, { sleepQuality: 8 }))
        await save('garmin', sleep(8))
        expect(row).toMatchObject({ sleepQuality: 8, sleepHours: 8 })
        await save('intervals', sleep(7, { sleepQuality: 4 }))
        expect(row).toMatchObject({ sleepQuality: 4, sleepHours: 8 })
      })

      it('keeps measured Fitbit quality with its recording', async () => {
        await save('garmin', sleep(8))
        await save('fitbit', sleep(5, { sleepQuality: 9 }))
        expect(row.sleepQuality).toBeUndefined()
      })

      it('stays with the device that recorded it first, in any number of syncs', async () => {
        await save('oura', oura)
        for (const _sync of [1, 2]) {
          await save('whoop', { ...sleep(6, { sleepScore: 54 }), hrv: 60 })
          expect(row).toMatchObject({ ...oura, hrv: 60 })
          await save('oura', oura)
          expect(row).toMatchObject(oura)
        }
      })

      it('follows a later revision by the same device', async () => {
        await save('garmin', { restingHr: 50 })
        await save('oura', sleep(3, { sleepScore: 40, sleepAwakeSecs: 900 }))
        await save('garmin', { hrv: 60 })
        await save('oura', oura)

        expect(row).toMatchObject({ ...oura, sleepAwakeSecs: null })
      })

      it.each(['intervals', 'healthkit', 'oauth:app-1'])(
        'goes from %s to the device itself for good',
        async (forwarder) => {
          await save(forwarder, sleep(8, { sleepScore: 90, avgSleepingHr: 48 }))
          await save('oura', oura)
          // The same recording, so the detail that Oura does not send still fits.
          expect(row).toMatchObject({ ...oura, avgSleepingHr: 48 })

          await save(forwarder, sleep(8, { sleepScore: 90, avgSleepingHr: 48 }))
          expect(row).toMatchObject(oura)
        }
      )

      it('drops the details of the night it replaces', async () => {
        await save('intervals', sleep(8, { sleepScore: 90, avgSleepingHr: 48 }))
        await save('whoop', sleep(6))

        expect(row).toMatchObject({ ...sleep(6), sleepScore: null, avgSleepingHr: null })
      })

      it('takes missing stages from another source only for the same duration', async () => {
        await save('whoop', sleep(6, { sleepScore: 54 }))
        await save('oura', oura)
        expect(row.sleepDeepSecs).toBeUndefined()

        await save('healthkit', sleep(6.1, { sleepScore: 99, sleepDeepSecs: HOUR }))
        expect(row).toMatchObject({ ...sleep(6), sleepScore: 54, sleepDeepSecs: HOUR })
      })

      it('ignores a score without a duration for the night of another device', async () => {
        await save('whoop', sleep(6))
        await save('polar', { sleepScore: 55, hrv: 60 })

        expect(row.sleepScore).toBeUndefined()
        expect(row.hrv).toBe(60)
      })

      it('keeps the details from one device when the athlete entered the duration', async () => {
        await save('manual', sleep(7))
        await save('oura', oura)
        await save('whoop', sleep(6, { sleepScore: 54 }))
        await save('oura', oura)

        expect(row).toMatchObject({ ...sleep(7), sleepScore: 86, sleepDeepSecs: 2 * HOUR })
      })

      it.each([
        ['no history', null, 8],
        ['a night of the source', [{ source: 'withings', changes: 'created' }], 7],
        [
          'a later night of another device',
          [
            { source: 'withings', changes: 'created' },
            { source: 'garmin', changes: { sleepSecs: { old: 25200, new: 28800 } } }
          ],
          8
        ],
        [
          'a night added to the day of another device',
          [
            { source: 'garmin', changes: 'created' },
            { source: 'withings', changes: { sleepSecs: { old: null, new: 28800 } } },
            { source: 'garmin', changes: { hrv: { old: null, new: 60 } } }
          ],
          7
        ]
      ])('reads the source from older records: %s', async (_label, history, hours) => {
        row = { id: '1', userId, date, updatedAt: date, ...sleep(8), history }
        await save('withings', sleep(7))

        expect(row.sleepHours).toBe(hours)
      })
    })

    it('protects what the athlete entered before the history named the fields', async () => {
      row = {
        id: '1',
        userId,
        date,
        updatedAt: date,
        weight: 72,
        restingHr: 52,
        rawJson: null,
        history: [
          { source: 'manual', changes: 'created' },
          { source: 'garmin', changes: { restingHr: { old: null, new: 52 } } }
        ]
      }
      await save('garmin', { weight: 74, restingHr: 50, hrv: 60, rawJson: { a: 1 } })

      expect(row).toMatchObject({ weight: 72, restingHr: 50, hrv: 60, rawJson: { a: 1 } })
    })

    it('keeps the raw data of Withings when a full snapshot replaces the rest', async () => {
      const withings = { measuredAt: { weight: 1 } }
      await save('intervals', { rawJson: { readiness: 83, mood: 2 } })
      await save('withings', { rawJson: { withings } })
      await save('intervals', { rawJson: { readiness: 81 } }, { replaceRawJson: true })

      expect(row.rawJson).toEqual({ readiness: 81, withings })
    })
  })
})
