import { beforeEach, describe, expect, it, vi } from 'vitest'
import { journeyService } from '../../../../../server/utils/services/journeyService'

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  findUnique: vi.fn(),
  update: vi.fn(),
  body: vi.fn()
}))

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    athleteJourneyEvent: {
      findUnique: mocks.findUnique,
      update: mocks.update,
      delete: vi.fn()
    }
  }
}))
vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../server/utils/date')>()),
  getUserTimezone: async () => 'UTC'
}))
vi.mock('../../../../../server/utils/nutrition/refresh-stored-fueling', () => ({
  refreshStoredFuelingPlans: mocks.refresh
}))

vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
vi.stubGlobal('getRouterParam', () => 'e1')
vi.stubGlobal('readBody', mocks.body)

const severe = {
  id: 'e1',
  userId: 'user-1',
  timestamp: new Date('2026-07-21T10:00:00Z'),
  category: 'GI_DISTRESS',
  severity: 8
}
const call = async (method: 'delete' | 'patch') => {
  const { default: handler } =
    method === 'delete'
      ? await import('../../../../../server/api/recovery-context/journey/[id].delete')
      : await import('../../../../../server/api/recovery-context/journey/[id].patch')
  return (handler as any)({})
}
const refreshedDays = () =>
  mocks.refresh.mock.calls[0]![1].map((day: Date) => day.toISOString().slice(0, 10))

describe('journey event changes and the stored fueling plans', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.findUnique.mockResolvedValue(severe)
    // The new explanation of a moved event is not what these tests are about
    vi.spyOn(journeyService, 'explainEvent').mockResolvedValue({
      metabolicSnapshot: {},
      suspectedTriggerId: undefined,
      analysis: '',
      remediation: ''
    })
  })

  it('refreshes the day and the next day of a deleted severe symptom', async () => {
    await call('delete')
    expect(refreshedDays()).toEqual(['2026-07-21', '2026-07-22'])
    // The stored targets of a past day hold the symptom's changes too
    expect(mocks.refresh.mock.calls[0]![3]).toMatchObject({ includePast: true })
  })

  it('refreshes the old and the new days of a corrected symptom', async () => {
    const corrected = { ...severe, timestamp: new Date('2026-07-24T10:00:00Z'), severity: 2 }
    mocks.update.mockResolvedValue(corrected)
    mocks.body.mockResolvedValue({
      timestamp: corrected.timestamp.toISOString(),
      eventType: 'SYMPTOM',
      category: 'GI_DISTRESS',
      severity: 2
    })

    await call('patch')

    expect(refreshedDays()).toEqual(['2026-07-21', '2026-07-22', '2026-07-24', '2026-07-25'])
  })

  it('refuses a move to a day that has not begun', async () => {
    vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
    mocks.body.mockResolvedValue({
      timestamp: new Date(Date.now() + 90 * 24 * 3600 * 1000).toISOString(),
      eventType: 'SYMPTOM',
      category: 'GI_DISTRESS',
      severity: 2
    })

    await expect(call('patch')).rejects.toMatchObject({
      statusCode: 400,
      message: 'A recovery event cannot be logged for a future day.'
    })
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('accepts the unchanged time of an old future event without its seconds', async () => {
    const day = new Date(Date.now() + 90 * 24 * 3600 * 1000).toISOString().slice(0, 10)
    const stored = { ...severe, timestamp: new Date(`${day}T10:00:42.500Z`) }
    mocks.findUnique.mockResolvedValue(stored)
    mocks.update.mockResolvedValue(stored)
    mocks.body.mockResolvedValue({
      timestamp: `${day}T10:00:00.000Z`,
      eventType: 'SYMPTOM',
      category: 'GI_DISTRESS',
      severity: 2
    })

    await call('patch')
    expect(mocks.update).toHaveBeenCalledOnce()
  })

  it('leaves the plans alone for a mild symptom', async () => {
    mocks.findUnique.mockResolvedValue({ ...severe, severity: 3 })
    await call('delete')
    expect(mocks.refresh).not.toHaveBeenCalled()
  })

  it('explains the event again when its time changed while it was being saved', async () => {
    const moved = { ...severe, timestamp: new Date('2026-07-21T14:00:00Z') }
    mocks.findUnique.mockResolvedValueOnce(severe).mockResolvedValue(moved)
    mocks.update
      .mockRejectedValueOnce(Object.assign(new Error('No record'), { code: 'P2025' }))
      .mockResolvedValue(severe)
    mocks.body.mockResolvedValue({
      timestamp: severe.timestamp.toISOString(),
      eventType: 'SYMPTOM',
      category: 'GI_DISTRESS',
      severity: 2
    })

    await call('patch')

    expect(mocks.update.mock.lastCall![0]).toMatchObject({
      where: { id: 'e1', timestamp: moved.timestamp },
      data: { timestamp: severe.timestamp, metabolicSnapshot: {} }
    })
  })
})

describe('journey event notes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.findUnique.mockResolvedValue({ ...severe, description: 'Left Achilles' })
    mocks.update.mockResolvedValue(severe)
  })

  it.each([
    [undefined, undefined],
    ['', null],
    [null, null]
  ])('saves a sent note of %j as %j', async (description, stored) => {
    mocks.body.mockResolvedValue({
      timestamp: severe.timestamp.toISOString(),
      eventType: 'SYMPTOM',
      category: 'GI_DISTRESS',
      severity: 7,
      description
    })

    await call('patch')

    expect(mocks.update.mock.calls[0]![0].data.description).toBe(stored)
  })
})

it('can correct just the time without writing back severity or notes', async () => {
  mocks.update.mockClear()
  mocks.findUnique.mockResolvedValue({ ...severe, eventType: 'SYMPTOM', description: 'Updated' })
  mocks.update.mockResolvedValue(severe)
  mocks.body.mockResolvedValue({ timestamp: severe.timestamp.toISOString() })
  await call('patch')
  const data = mocks.update.mock.lastCall![0].data
  expect(data.timestamp).toEqual(severe.timestamp)
  expect(data.description).toBeUndefined()
  expect(data.severity).toBeUndefined()
})

it.each([
  [{ category: 'MUSCLE_PAIN' }, 'SYMPTOM'],
  [{ category: 'MUSCLE_PAIN', eventType: 'WELLNESS_CHECK' }, 'WELLNESS_CHECK'],
  [{ category: 'FATIGUE' }, undefined]
])('saves %o of an illness with the type %s', async (body, eventType) => {
  mocks.findUnique.mockResolvedValue({
    ...severe,
    category: 'FATIGUE',
    eventType: 'WELLNESS_CHECK'
  })
  mocks.update.mockClear()
  mocks.update.mockResolvedValue(severe)
  mocks.body.mockResolvedValue(body)
  await call('patch')
  expect(mocks.update.mock.lastCall![0].data.eventType).toBe(eventType)
})
