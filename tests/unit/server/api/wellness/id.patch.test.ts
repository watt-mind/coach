import { beforeEach, describe, expect, it, vi } from 'vitest'

import { prisma } from '../../../../../server/utils/db'
import { formatReadiness } from '../../../../../shared/readiness'
import { recalculateStressAfterDate } from '../../../../../server/utils/calculate-workout-stress'
import { requireAuth } from '../../../../../server/utils/auth-guard'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getRouterParam', (event: any, name: string) => event.params?.[name])
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) => {
  const error = new Error(err.message || err.statusMessage)
  ;(error as any).statusCode = err.statusCode
  ;(error as any).statusMessage = err.statusMessage
  return error
})

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn()
}))

vi.mock('../../../../../server/utils/calculate-workout-stress', () => ({
  recalculateStressAfterDate: vi.fn(async () => 1)
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    $transaction: vi.fn(),
    bodyMeasurementEntry: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn()
    },
    wellness: {
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn()
    }
  }
}))

const getHandler = async () => {
  const mod = await import('../../../../../server/api/wellness/[id].patch')
  return mod.default
}

describe('PATCH /api/wellness/:id', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(prisma.$transaction).mockImplementation(async (callback: any) => callback(prisma))
    vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1' } as any)
    vi.mocked(prisma.bodyMeasurementEntry.findMany).mockResolvedValue([])
    vi.mocked(prisma.wellness.findUnique).mockResolvedValue({
      id: '11111111-1111-4111-8111-111111111111',
      date: new Date('2026-03-04T00:00:00Z'),
      userId: 'user-1'
    } as any)
    vi.mocked(prisma.wellness.update).mockResolvedValue({
      id: '11111111-1111-4111-8111-111111111111',
      date: new Date('2026-03-04T00:00:00Z'),
      userId: 'user-1'
    } as any)
  })

  it.each([
    ['session', 1],
    ['oauth', 0]
  ])(
    'takes the unchanged number of a device score as a percentage only from our form (%s)',
    async (authType, updates) => {
      vi.mocked(prisma.wellness.findUnique).mockResolvedValue({
        id: '11111111-1111-4111-8111-111111111111',
        date: new Date('2026-03-04T00:00:00Z'),
        userId: 'user-1',
        readiness: 7,
        lastSource: 'garmin',
        history: [{ source: 'garmin', changes: 'created' }]
      } as any)
      const handler = await getHandler()

      await handler({
        context: { authType },
        params: { id: '11111111-1111-4111-8111-111111111111' },
        body: { readiness: 7 }
      } as any)

      expect(prisma.wellness.update).toHaveBeenCalledTimes(updates)
      if (updates) {
        const { data } = vi.mocked(prisma.wellness.update).mock.calls[0]![0] as any
        expect(formatReadiness(7, data)).toBe('7%')
      }
    }
  )

  it('accepts manual SpO2 updates without rejecting the request', async () => {
    const handler = await getHandler()

    await handler({
      params: { id: '11111111-1111-4111-8111-111111111111' },
      body: {
        spO2: 97.5,
        comments: null
      }
    } as any)

    expect(prisma.wellness.update).toHaveBeenCalledWith({
      where: { id: '11111111-1111-4111-8111-111111111111' },
      data: expect.objectContaining({
        spO2: 97.5,
        comments: null
      })
    })
  })

  it.each([
    ['a new illness tag', { hrv: 60 }, { tags: 'Sick' }, true],
    [
      'another description of an event',
      { tags: 'Sick', comments: 'cold' },
      { comments: 'fever' },
      true
    ],
    ['a removed tag', { tags: 'Injured' }, { tags: null }, true],
    ['a comment on a day without events', { hrv: 60 }, { comments: 'nice day' }, false]
  ])('resets the stored analysis after %s: %#', async (_label, stored, body, isReset) => {
    vi.mocked(prisma.wellness.findUnique).mockResolvedValue({
      id: '11111111-1111-4111-8111-111111111111',
      date: new Date('2026-03-04T00:00:00Z'),
      userId: 'user-1',
      aiAnalysisStatus: 'COMPLETED',
      ...stored
    } as any)
    const handler = await getHandler()

    await handler({ params: { id: '11111111-1111-4111-8111-111111111111' }, body } as any)

    const { data } = vi.mocked(prisma.wellness.update).mock.calls[0]![0] as any
    expect(data.aiAnalysisStatus).toBe(isReset ? 'NOT_STARTED' : undefined)
  })

  it.each([
    [82, 1],
    [72, 0]
  ])('compares a weight of %i with the one corrected in Measurements', async (weight, updates) => {
    const id = '11111111-1111-4111-8111-111111111111'
    const date = new Date('2026-03-04T00:00:00Z')
    const row = { id, date, userId: 'user-1', weight: 82 }
    vi.mocked(prisma.wellness.findUnique).mockResolvedValue(row as any)
    vi.mocked(prisma.bodyMeasurementEntry.findMany)
      .mockResolvedValueOnce([
        {
          sourceRefId: id,
          metricKey: 'weight',
          value: 72,
          recordedAt: date,
          customMetrics: { userEdited: true, previousValues: [82] }
        }
      ] as any)
      .mockResolvedValue([])
    const handler = await getHandler()

    await handler({ params: { id }, body: { weight } } as any)

    expect(prisma.wellness.update).toHaveBeenCalledTimes(updates)
  })

  it('normalizes fractional SpO2 payloads before saving', async () => {
    const handler = await getHandler()

    await handler({
      params: { id: '11111111-1111-4111-8111-111111111111' },
      body: {
        spO2: 0.976,
        customMetrics: {
          note: 'manual'
        }
      }
    } as any)

    expect(prisma.wellness.update).toHaveBeenCalledWith({
      where: { id: '11111111-1111-4111-8111-111111111111' },
      data: expect.objectContaining({
        spO2: 97.6,
        customMetrics: {
          note: 'manual'
        }
      })
    })
  })
  it('keeps the other custom metrics of an edit that sends one', async () => {
    const id = '11111111-1111-4111-8111-111111111111'
    vi.mocked(prisma.wellness.findUnique).mockResolvedValue({
      id,
      date: new Date('2026-03-04T00:00:00Z'),
      userId: 'user-1',
      customMetrics: { a: 3, b: 2 }
    } as any)
    const handler = await getHandler()

    await handler({ params: { id }, body: { customMetrics: { b: 4 } } } as any)

    const { data } = vi.mocked(prisma.wellness.update).mock.calls[0]![0] as any
    expect(data.customMetrics).toEqual({ a: 3, b: 4 })
  })
  // What Prisma reports with the current driver adapter, the previous one, and the classic engine.
  it.each([
    { driverAdapterError: { cause: { constraint: { index: 'Wellness_userId_date_key' } } } },
    { driverAdapterError: { cause: { constraint: { fields: ['"userId"', 'date'] } } } },
    { target: ['userId', 'date'] }
  ])('answers 409 when the new date has a record already (%j)', async (meta) => {
    vi.mocked(prisma.wellness.update).mockRejectedValue(
      Object.assign(new Error('Unique constraint failed'), { code: 'P2002', meta })
    )
    const handler = await getHandler()

    await expect(
      handler({
        params: { id: '11111111-1111-4111-8111-111111111111' },
        body: { date: '2026-03-05' }
      } as any)
    ).rejects.toMatchObject({ statusCode: 409 })
  })

  it('keeps answering 500 for a conflict on another index', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(prisma.wellness.update).mockRejectedValue(
      Object.assign(new Error('Unique constraint failed'), {
        code: 'P2002',
        meta: { driverAdapterError: { cause: { constraint: { index: 'Wellness_pkey' } } } }
      })
    )
    const handler = await getHandler()

    await expect(
      handler({
        params: { id: '11111111-1111-4111-8111-111111111111' },
        body: { date: '2026-03-05' }
      } as any)
    ).rejects.toMatchObject({ statusCode: 500 })
  })

  it.each(['manual', 'withings'])(
    'retires %s entries through the real PATCH writer and supports re-entry',
    async (source) => {
      const id = '11111111-1111-4111-8111-111111111111'
      let wellness: any = {
        id,
        userId: 'user-1',
        date: new Date('2026-03-04T00:00:00Z'),
        weight: 70,
        bodyFat: 18,
        rawJson: { withings: { fatRatio: 18 } }
      }
      const entries: any[] = []
      const matches = (entry: any, where: any) =>
        Object.entries(where).every(([key, value]: any) =>
          value && typeof value === 'object' && 'in' in value
            ? value.in.includes(entry[key])
            : entry[key] === value
        )
      vi.mocked(prisma.wellness.findUnique).mockImplementation((async () => wellness) as any)
      vi.mocked(prisma.wellness.update).mockImplementation(
        (async ({ data }: any) => (wellness = { ...wellness, ...data })) as any
      )
      vi.mocked(prisma.bodyMeasurementEntry.findFirst).mockImplementation(
        (async ({ where }: any) => entries.find((e) => matches(e, where)) || null) as any
      )
      vi.mocked(prisma.bodyMeasurementEntry.create).mockImplementation((async ({ data }: any) => {
        const entry = { id: String(entries.length), isDeleted: false, ...data }
        entries.push(entry)
        return entry
      }) as any)
      vi.mocked(prisma.bodyMeasurementEntry.update).mockImplementation((async ({
        where,
        data
      }: any) =>
        Object.assign(
          entries.find((e) => e.id === where.id),
          data
        )) as any)
      vi.mocked(prisma.bodyMeasurementEntry.updateMany).mockImplementation((async ({
        where,
        data
      }: any) => {
        const selected = entries.filter((e) => matches(e, where))
        selected.forEach((e) => Object.assign(e, data))
        return { count: selected.length }
      }) as any)
      const { bodyMeasurementService } =
        await import('../../../../../server/utils/services/bodyMeasurementService')
      await bodyMeasurementService.recordWellnessMetrics('user-1', wellness, source)
      entries.push(
        ...[
          { userId: 'other', sourceRefId: id, metricKey: 'weight' },
          { userId: 'user-1', sourceRefId: 'other', metricKey: 'weight' },
          { userId: 'user-1', sourceRefId: id, metricKey: 'muscle_mass_kg' },
          { userId: 'user-1', sourceRefId: null, metricKey: 'weight' }
        ].map((e) => ({ ...e, sourceRefType: 'wellness', isDeleted: false }))
      )
      const handler = await getHandler()
      const patch = (body: any) => handler({ params: { id }, body } as any)
      await patch({ comments: 'omitted measurements' })
      expect(entries.slice(0, 2).every((e) => !e.isDeleted)).toBe(true)
      await patch({ weight: null, bodyFat: null })
      expect(
        entries
          .filter(
            (e) =>
              e.sourceRefId === id &&
              e.userId === 'user-1' &&
              ['weight', 'body_fat_pct'].includes(e.metricKey)
          )
          .every((e) => e.isDeleted)
      ).toBe(true)
      expect(entries.slice(2, 6).every((e) => !e.isDeleted)).toBe(true)
      await patch({ weight: null, bodyFat: null })
      await patch({ weight: 72, bodyFat: 19 })
      expect(entries.some((e) => !e.isDeleted && e.metricKey === 'weight' && e.value === 72)).toBe(
        true
      )
      expect(
        entries.some((e) => !e.isDeleted && e.metricKey === 'body_fat_pct' && e.value === 19)
      ).toBe(true)
    }
  )
  it.each([
    ['weight', 'weight'],
    ['bodyFat', 'body_fat_pct']
  ])('clears only explicitly supplied %s', async (field, metric) => {
    const id = '11111111-1111-4111-8111-111111111111'
    const record = { id, userId: 'user-1', date: new Date('2026-03-04'), weight: 70, bodyFat: 18 }
    vi.mocked(prisma.wellness.findUnique).mockResolvedValue(record as any)
    vi.mocked(prisma.wellness.update).mockResolvedValue({ ...record, [field!]: null } as any)
    const handler = await getHandler()
    await handler({ params: { id }, body: { [field!]: null } } as any)
    expect(prisma.bodyMeasurementEntry.updateMany).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        sourceRefType: 'wellness',
        sourceRefId: id,
        metricKey: { in: [metric] },
        isDeleted: false
      },
      data: { isDeleted: true }
    })
    // The other value was not sent, so it stays with whoever recorded it.
    expect(prisma.bodyMeasurementEntry.create).not.toHaveBeenCalled()
  })

  it('records only the values the edit changed', async () => {
    const id = '11111111-1111-4111-8111-111111111111'
    const record = { id, userId: 'user-1', date: new Date('2026-03-04'), weight: 70, sleepHours: 7 }
    vi.mocked(prisma.wellness.findUnique).mockResolvedValue(record as any)
    vi.mocked(prisma.wellness.update).mockResolvedValue({ ...record, sleepHours: 8 } as any)
    const handler = await getHandler()

    await handler({ params: { id }, body: { weight: 70, sleepHours: 8 } } as any)

    expect(prisma.bodyMeasurementEntry.create).not.toHaveBeenCalled()
  })

  it.each([
    { weight: 610 },
    { weight: 6.1 },
    { sleepHours: 99 },
    { systolic: 80, diastolic: 120 },
    { systolic: 60 }
  ])('rejects %j', async (body) => {
    const id = '11111111-1111-4111-8111-111111111111'
    const record = { id, userId: 'user-1', date: new Date('2026-03-04'), diastolic: 75 }
    vi.mocked(prisma.wellness.findUnique).mockResolvedValue(record as any)
    const handler = await getHandler()

    await expect(handler({ params: { id }, body } as any)).rejects.toMatchObject({
      statusCode: 400
    })
    expect(prisma.wellness.update).not.toHaveBeenCalled()
  })

  it.each([0, -70])('lets other edits through when the stored weight is %s', async (weight) => {
    const id = '11111111-1111-4111-8111-111111111111'
    const record = { id, userId: 'user-1', date: new Date('2026-03-04'), weight }
    vi.mocked(prisma.wellness.findUnique).mockResolvedValue(record as any)
    vi.mocked(prisma.wellness.update).mockResolvedValue({ ...record, sleepHours: 8 } as any)
    const handler = await getHandler()

    await handler({ params: { id }, body: { weight, sleepHours: 8 } } as any)

    expect(prisma.wellness.update).toHaveBeenCalled()
  })

  it.each(['retirement', 'surviving write', 'none'])(
    'rolls back wellness, history and measurements on %s failure',
    async (failure) => {
      const id = '11111111-1111-4111-8111-111111111111'
      let committed: any = {
        wellness: {
          id,
          userId: 'user-1',
          date: new Date('2026-03-04'),
          weight: 70,
          bodyFat: 18,
          history: []
        },
        entries: [
          {
            id: 'entry-1',
            userId: 'user-1',
            sourceRefId: id,
            metricKey: 'weight',
            value: 70,
            isDeleted: false
          }
        ]
      }
      const before = structuredClone(committed)
      vi.mocked(prisma.wellness.findUnique).mockImplementation((async () =>
        structuredClone(committed.wellness)) as any)
      // Only the transaction client writes to the staged copy. Root writes commit immediately,
      // so forgetting to pass tx cannot accidentally receive rollback semantics in this fixture.
      vi.mocked(prisma.wellness.update).mockImplementation((async ({ data }: any) =>
        Object.assign(committed.wellness, data)) as any)
      vi.mocked(prisma.$transaction).mockImplementation(async (callback: any) => {
        const staged = structuredClone(committed)
        const tx = {
          wellness: {
            update: vi.fn(async ({ data }: any) => Object.assign(staged.wellness, data))
          },
          bodyMeasurementEntry: {
            updateMany: vi.fn(async () => {
              if (failure === 'retirement') throw new Error('retirement unavailable')
              staged.entries[0].isDeleted = true
              return { count: 1 }
            }),
            findFirst: vi.fn(async () => null),
            create: vi.fn(async () => {
              if (failure === 'surviving write') throw new Error('surviving write unavailable')
              const entry = { id: 'new-body-fat', metricKey: 'body_fat_pct', value: 19 }
              staged.entries.push(entry)
              return entry
            })
          }
        }
        const result = await callback(tx)
        committed = staged
        return result
      })
      // Root delegates fail too: a writer escaping tx must not appear successful.
      vi.mocked(prisma.bodyMeasurementEntry.updateMany).mockRejectedValue(
        new Error('root retirement')
      )
      vi.mocked(prisma.bodyMeasurementEntry.create).mockRejectedValue(new Error('root write'))
      const handler = await getHandler()
      const patch = () => handler({ params: { id }, body: { weight: null, bodyFat: 19 } } as any)
      if (failure === 'none') {
        await expect(patch()).resolves.toMatchObject({ success: true })
        expect(committed.wellness.weight).toBeNull()
        expect(committed.wellness.history).toHaveLength(1)
        expect(committed.entries[0].isDeleted).toBe(true)
        expect(committed.entries[1]).toMatchObject({ metricKey: 'body_fat_pct', value: 19 })
      } else {
        await expect(patch()).rejects.toMatchObject({ statusCode: 500 })
        expect(committed).toEqual(before)
      }
      expect(prisma.$transaction).toHaveBeenCalledTimes(1)
      expect(prisma.wellness.update).not.toHaveBeenCalled()
      expect(prisma.bodyMeasurementEntry.updateMany).not.toHaveBeenCalled()
      expect(prisma.bodyMeasurementEntry.findFirst).not.toHaveBeenCalled()
      expect(prisma.bodyMeasurementEntry.create).not.toHaveBeenCalled()
    }
  )

  it.each([
    ['a changed input', { sleepHours: 3 }, true],
    ['an unchanged input', { sleepHours: 8 }, false],
    ['a note', { comments: 'note' }, false]
  ])('resets stored analysis for %s only when needed', async (_label, body, reset) => {
    const id = '11111111-1111-4111-8111-111111111111'
    vi.mocked(prisma.wellness.findUnique).mockResolvedValue({
      id,
      userId: 'user-1',
      date: new Date('2026-03-04'),
      sleepHours: 8,
      aiAnalysisStatus: 'COMPLETED'
    } as any)
    const handler = await getHandler()

    await handler({ params: { id }, body } as any)

    const data: any = vi.mocked(prisma.wellness.update).mock.calls[0]?.[0].data ?? {}
    expect(data.aiAnalysisStatus).toBe(reset ? 'NOT_STARTED' : undefined)
    expect('aiAnalysisJson' in data).toBe(reset)
    expect('aiAnalyzedAt' in data).toBe(reset)
  })

  it.each([0, -70])('rejects weight %s', async (weight) => {
    const handler = await getHandler()

    await expect(
      handler({
        params: { id: '11111111-1111-4111-8111-111111111111' },
        body: { weight }
      } as any)
    ).rejects.toMatchObject({ statusCode: 400 })
    expect(prisma.wellness.update).not.toHaveBeenCalled()
  })

  // Garmin saves only the seconds, so the form fills in the hours.
  it.each([
    ['a note', { comments: 'x', sleepHours: 7.5, sleepSecs: 27120 }, {}],
    ['the hours', { sleepHours: 8, sleepSecs: 27120 }, { sleepHours: 8, sleepSecs: 28800 }],
    ['the seconds', { sleepHours: 7.5, sleepSecs: 28800 }, { sleepHours: 8, sleepSecs: 28800 }]
  ])('reads an edit of %s when only seconds are stored', async (_label, body, saved) => {
    const id = '11111111-1111-4111-8111-111111111111'
    vi.mocked(prisma.wellness.findUnique).mockResolvedValue({
      id,
      userId: 'user-1',
      date: new Date('2026-03-04T00:00:00Z'),
      sleepHours: null,
      sleepSecs: 27120
    } as any)
    const handler = await getHandler()

    await handler({ params: { id }, body } as any)

    const { sleepHours, sleepSecs }: any = vi.mocked(prisma.wellness.update).mock.calls[0]![0].data
    expect({ sleepHours, sleepSecs }).toEqual({
      sleepHours: undefined,
      sleepSecs: undefined,
      ...saved
    })
  })

  it('does not retire another user’s measurements', async () => {
    vi.mocked(prisma.wellness.findUnique).mockResolvedValue({ userId: 'other' } as any)
    const handler = await getHandler()
    await expect(
      handler({
        params: { id: '11111111-1111-4111-8111-111111111111' },
        body: { weight: null }
      } as any)
    ).rejects.toMatchObject({ statusCode: 404 })
    expect(prisma.bodyMeasurementEntry.updateMany).not.toHaveBeenCalled()
  })

  it.each([
    [
      { sleepHours: 8, sleepSecs: 25200 },
      { sleepHours: 8, sleepSecs: 28800 }
    ],
    [
      { sleepHours: 7, sleepSecs: 30600 },
      { sleepHours: 8.5, sleepSecs: 30600 }
    ]
  ])('derives the other sleep duration from the edited one in %o', async (body, saved) => {
    const id = '11111111-1111-4111-8111-111111111111'
    vi.mocked(prisma.wellness.findUnique).mockResolvedValue({
      id,
      userId: 'user-1',
      date: new Date('2026-03-04T00:00:00Z'),
      sleepHours: 7,
      sleepSecs: 25200
    } as any)
    const handler = await getHandler()

    await handler({ params: { id }, body } as any)

    expect(prisma.wellness.update).toHaveBeenCalledWith({
      where: { id },
      data: expect.objectContaining(saved)
    })
  })

  it.each([
    ['fitness', { ctl: 42 }, ['2026-03-04']],
    ['fatigue, cleared', { atl: null }, ['2026-03-04']],
    ['the date to a later one', { date: '2026-03-09' }, ['2026-03-04']],
    ['the date to an earlier one', { date: '2026-03-01' }, ['2026-03-01']],
    ['something else', { hrv: 50 }, []]
  ])('recalculates the later workouts after an edit of %s', async (_name, body, from) => {
    const id = '11111111-1111-4111-8111-111111111111'
    const row = { id, userId: 'user-1', date: new Date('2026-03-04'), ctl: 1, atl: 6 }
    vi.mocked(prisma.wellness.findUnique).mockResolvedValue(row as any)
    vi.mocked(prisma.wellness.update).mockImplementation((async ({ data }: any) => ({
      ...row,
      ...data
    })) as any)
    vi.mocked(recalculateStressAfterDate).mockRejectedValue(new Error('Transaction timed out'))

    const handler = await getHandler()
    expect(await handler({ params: { id }, body } as any)).toMatchObject({ success: true })

    expect(vi.mocked(recalculateStressAfterDate).mock.calls).toEqual(
      from.map((day) => ['user-1', new Date(day)])
    )
  })

  it('starts again from the new row when an import wrote in between', async () => {
    const id = '11111111-1111-4111-8111-111111111111'
    const row = { id, userId: 'user-1', date: new Date('2026-03-04T00:00:00Z'), weight: 70 }
    const imported = { source: 'garmin', changes: { weight: { old: 70, new: 74 } } }
    vi.mocked(prisma.wellness.findUnique)
      .mockResolvedValueOnce({ ...row, updatedAt: new Date(1), history: [] } as any)
      .mockResolvedValueOnce({
        ...row,
        weight: 74,
        updatedAt: new Date(2),
        history: [imported]
      } as any)
    vi.mocked(prisma.wellness.update).mockRejectedValueOnce(
      Object.assign(new Error('not found'), { code: 'P2025' })
    )

    const handler = await getHandler()
    await handler({ params: { id }, body: { weight: 72 } } as any)

    expect(prisma.wellness.update).toHaveBeenLastCalledWith({
      where: { id, updatedAt: new Date(2) },
      data: expect.objectContaining({
        weight: 72,
        history: [imported, expect.objectContaining({ source: 'manual_edit' })]
      })
    })
  })
})

describe('PATCH /api/wellness/:id with a new date', () => {
  it.each([
    ['2026-03-10T23:30:00-07:00', '2026-03-10'],
    ['2026-03-10T00:00:00.000Z', '2026-03-10'],
    ['2026-03-10', '2026-03-10']
  ])("moves the entry dated %s to the athlete's day %s", async (date, day) => {
    vi.mocked(requireAuth).mockResolvedValue({
      id: 'user-1',
      timezone: 'America/Los_Angeles'
    } as any)
    vi.mocked(prisma.wellness.update).mockClear()
    const handler = await getHandler()

    await handler({
      context: {},
      params: { id: '11111111-1111-4111-8111-111111111111' },
      body: { date }
    } as any)

    expect(vi.mocked(prisma.wellness.update).mock.calls[0]![0].data.date).toEqual(
      new Date(`${day}T00:00:00Z`)
    )
  })
})
