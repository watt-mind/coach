import { isWriteRefusal } from '../../../../../server/utils/ai-tools/write-refusal'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { journeyTools } from '../../../../../server/utils/ai-tools/journey'
import {
  journeyService,
  reexplainedFields,
  refreshFuelingAfterSymptom
} from '../../../../../server/utils/services/journeyService'
import { prisma } from '../../../../../server/utils/db'

vi.mock('../../../../../server/utils/services/journeyService', () => ({
  journeyService: {
    recordEvent: vi.fn()
  },
  refreshFuelingAfterSymptom: vi.fn(),
  reexplainedFields: vi.fn()
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    athleteJourneyEvent: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      delete: vi.fn()
    }
  }
}))

describe('journeyTools', () => {
  const userId = 'user-123'

  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('record_wellness_event', () => {
    it('defaults to now when no timestamp is provided', async () => {
      const now = new Date('2026-07-28T12:00:00Z')
      vi.useFakeTimers()
      vi.setSystemTime(now)

      const tools = journeyTools(userId, 'UTC', { aiRequireToolApproval: false } as any)
      vi.mocked(journeyService.recordEvent).mockResolvedValue({
        event: { id: 'e1', timestamp: now, category: 'FATIGUE', severity: 5 },
        rca: null,
        remediation: null
      } as any)

      await tools.record_wellness_event.execute(
        {
          event_type: 'WELLNESS_CHECK',
          category: 'FATIGUE',
          severity: 5
        } as any,
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(journeyService.recordEvent).toHaveBeenCalledWith(
        expect.objectContaining({ userId, timestamp: now })
      )
    })

    it('passes through an absolute ISO timestamp unchanged', async () => {
      const tools = journeyTools(userId, 'America/Los_Angeles', {
        aiRequireToolApproval: false
      } as any)
      vi.mocked(journeyService.recordEvent).mockResolvedValue({
        event: { id: 'e1', timestamp: new Date(), category: 'FATIGUE', severity: 5 },
        rca: null,
        remediation: null
      } as any)

      await tools.record_wellness_event.execute(
        {
          timestamp: '2026-07-15T09:00:00Z',
          event_type: 'WELLNESS_CHECK',
          category: 'FATIGUE',
          severity: 5
        } as any,
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(journeyService.recordEvent).toHaveBeenCalledWith(
        expect.objectContaining({ timestamp: new Date('2026-07-15T09:00:00Z') })
      )
    })

    it('anchors an HH:mm timestamp to the athlete local "today", not server/UTC time', async () => {
      // "Now" is 2026-07-28T03:00:00Z, which is already 2026-07-28 in UTC but
      // still the evening of 2026-07-27 in America/Los_Angeles (PDT, UTC-7).
      // A bare "22:00" should be interpreted as 22:00 on the athlete's local
      // calendar day (2026-07-27), not on the server/UTC calendar day.
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-07-28T03:00:00Z'))

      const tools = journeyTools(userId, 'America/Los_Angeles', {
        aiRequireToolApproval: false
      } as any)
      vi.mocked(journeyService.recordEvent).mockResolvedValue({
        event: { id: 'e1', timestamp: new Date(), category: 'SLEEP', severity: 3 },
        rca: null,
        remediation: null
      } as any)

      await tools.record_wellness_event.execute(
        {
          timestamp: '22:00',
          event_type: 'RECOVERY_NOTE',
          category: 'SLEEP',
          severity: 3
        } as any,
        { toolCallId: '1', messages: [], context: {} }
      )

      // 2026-07-27T22:00 local (PDT, UTC-7) => 2026-07-28T05:00:00Z
      expect(journeyService.recordEvent).toHaveBeenCalledWith(
        expect.objectContaining({ timestamp: new Date('2026-07-28T05:00:00.000Z') })
      )
    })
  })

  describe('get_wellness_events', () => {
    it('should search across the full local day (UTC timezone) for a single date', async () => {
      const tools = journeyTools(userId, 'UTC', { aiRequireToolApproval: false } as any)
      vi.mocked(prisma.athleteJourneyEvent.findMany).mockResolvedValue([])

      await tools.get_wellness_events.execute(
        { start_date: '2025-07-29' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(prisma.athleteJourneyEvent.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            userId,
            timestamp: {
              gte: new Date('2025-07-29T00:00:00.000Z'),
              lte: new Date('2025-07-29T23:59:59.999Z')
            }
          })
        })
      )
    })

    it('should use athlete local-day boundaries (not raw UTC) when timezone is behind UTC', async () => {
      // America/Los_Angeles is UTC-7 in late July (PDT). An event recorded
      // late on the LA calendar day 2025-07-29 lands on 2025-07-30 in UTC, so
      // the query window must extend past raw UTC midnight of 2025-07-29 to
      // capture it.
      const tools = journeyTools(userId, 'America/Los_Angeles', {
        aiRequireToolApproval: false
      } as any)
      vi.mocked(prisma.athleteJourneyEvent.findMany).mockResolvedValue([])

      await tools.get_wellness_events.execute(
        { start_date: '2025-07-29' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(prisma.athleteJourneyEvent.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            timestamp: {
              gte: new Date('2025-07-29T07:00:00.000Z'),
              lte: new Date('2025-07-30T06:59:59.999Z')
            }
          })
        })
      )
    })
  })

  describe('update_wellness_event', () => {
    it('returns an error when the event is not found', async () => {
      const tools = journeyTools(userId, 'UTC', { aiRequireToolApproval: false } as any)
      vi.mocked(prisma.athleteJourneyEvent.findUnique).mockResolvedValue(null)

      const result = await tools.update_wellness_event.execute(
        { id: 'missing' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result).toEqual({ error: 'Event not found or unauthorized.' })
    })

    it('anchors an HH:mm timestamp update to the event local calendar day, not raw UTC', async () => {
      // existing.timestamp (2026-07-16T05:00:00Z) is 2026-07-15T22:00 local
      // in America/Los_Angeles (PDT, UTC-7) -- i.e. already "the 16th" in
      // UTC but still "the 15th" locally. Updating the time-of-day must
      // preserve the athlete's local day (the 15th), not the server/UTC day.
      const tools = journeyTools(userId, 'America/Los_Angeles', {
        aiRequireToolApproval: false
      } as any)
      const existing = {
        id: 'evt-1',
        userId,
        timestamp: new Date('2026-07-16T05:00:00Z'),
        category: 'SLEEP',
        severity: 4
      }
      vi.mocked(prisma.athleteJourneyEvent.findUnique).mockResolvedValue(existing as any)
      vi.mocked(prisma.athleteJourneyEvent.update).mockResolvedValue({
        ...existing,
        timestamp: new Date('2026-07-15T13:30:00.000Z')
      } as any)

      await tools.update_wellness_event.execute(
        { id: 'evt-1', timestamp: '06:30' },
        { toolCallId: '1', messages: [], context: {} }
      )

      // 2026-07-15T06:30 local (PDT, UTC-7) => 2026-07-15T13:30:00Z
      expect(prisma.athleteJourneyEvent.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: 'evt-1' }),
          data: expect.objectContaining({
            timestamp: new Date('2026-07-15T13:30:00.000Z')
          })
        })
      )
    })
  })

  it('makes no injury of an illness that is corrected to muscle pain', async () => {
    const tools = journeyTools(userId, 'UTC', { aiRequireToolApproval: false } as any)
    const options = { toolCallId: '1', messages: [], context: {} }
    const illness = {
      id: 'e1',
      timestamp: new Date(),
      category: 'FATIGUE',
      eventType: 'WELLNESS_CHECK',
      severity: 5
    }
    vi.mocked(prisma.athleteJourneyEvent.findUnique).mockResolvedValue(illness as any)
    vi.mocked(prisma.athleteJourneyEvent.update).mockImplementation((async ({ data }: any) => ({
      ...illness,
      ...Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined))
    })) as any)
    const correct = async (change: object) =>
      ((await tools.update_wellness_event.execute!({ id: 'e1', ...change }, options)) as any).event

    expect(await correct({ category: 'MUSCLE_PAIN' })).toMatchObject({ kind: 'MUSCLE_PAIN' })
    expect(await correct({ category: 'MUSCLE_PAIN', event_type: 'WELLNESS_CHECK' })).toMatchObject({
      kind: 'INJURY'
    })
    expect(await correct({ severity: 3 })).toMatchObject({ kind: 'ILLNESS', severity: 3 })
  })

  it('lets the stored fueling plans follow a changed or deleted symptom', async () => {
    const tools = journeyTools(userId, 'UTC', { aiRequireToolApproval: false } as any)
    const options = { toolCallId: '1', messages: [], context: {} }
    const event = { id: 'e1', timestamp: new Date(), category: 'FATIGUE', severity: 8 }
    const milder = { ...event, severity: 2 }
    vi.mocked(prisma.athleteJourneyEvent.findUnique).mockResolvedValue(event as any)
    vi.mocked(prisma.athleteJourneyEvent.update).mockResolvedValue(milder as any)

    await tools.update_wellness_event.execute!({ id: 'e1', severity: 2 }, options)
    expect(refreshFuelingAfterSymptom).toHaveBeenLastCalledWith(userId, [event, milder])

    await tools.delete_wellness_event.execute!({ id: 'e1' }, options)
    expect(refreshFuelingAfterSymptom).toHaveBeenLastCalledWith(userId, [event])
  })

  describe('delete_wellness_event', () => {
    it('deletes an existing event', async () => {
      const tools = journeyTools(userId, 'UTC', { aiRequireToolApproval: false } as any)
      vi.mocked(prisma.athleteJourneyEvent.findUnique).mockResolvedValue({
        id: 'evt-1',
        userId
      } as any)
      vi.mocked(prisma.athleteJourneyEvent.delete).mockResolvedValue({} as any)

      const result = await tools.delete_wellness_event.execute(
        { id: 'evt-1' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(prisma.athleteJourneyEvent.delete).toHaveBeenCalledWith({ where: { id: 'evt-1' } })
      expect(result).toEqual({ message: 'Successfully deleted wellness event.' })
    })
  })

  it('changes and deletes no event that changed after the approval was prepared', async () => {
    const tools = journeyTools(userId, 'UTC', { aiRequireToolApproval: true } as any)
    const event = { id: 'e1', timestamp: new Date(), category: 'FATIGUE', severity: 8 }
    vi.mocked(prisma.athleteJourneyEvent.findUnique).mockResolvedValue(event as any)
    const refuseIfChanged = vi.fn(() => ({ success: false, error: 'Changed' }))
    const options = { toolCallId: '1', messages: [], context: { refuseIfChanged } } as any

    for (const result of [
      await tools.update_wellness_event.execute!({ id: 'e1', severity: 2 }, options),
      await tools.delete_wellness_event.execute!({ id: 'e1' }, options)
    ]) {
      expect(isWriteRefusal(result)).toBe(true)
    }
    expect(refuseIfChanged).toHaveBeenCalledWith(event)
    expect(prisma.athleteJourneyEvent.update).not.toHaveBeenCalled()
    expect(prisma.athleteJourneyEvent.delete).not.toHaveBeenCalled()
  })

  it('keeps an event that is corrected while its deletion runs', async () => {
    const tools = journeyTools(userId, 'UTC', { aiRequireToolApproval: false } as any)
    const event = { id: 'e1', timestamp: new Date(), category: 'FATIGUE', severity: 8 }
    vi.mocked(prisma.athleteJourneyEvent.findUnique).mockResolvedValue(event as any)
    vi.mocked(prisma.athleteJourneyEvent.delete).mockRejectedValueOnce(
      Object.assign(new Error('No record'), { code: 'P2025' })
    )

    const result = await tools.delete_wellness_event.execute!({ id: 'e1' }, {
      toolCallId: '1',
      messages: []
    } as any)

    expect(isWriteRefusal(result)).toBe(true)
    expect(vi.mocked(prisma.athleteJourneyEvent.delete).mock.lastCall![0].where).toMatchObject({
      id: 'e1',
      severity: 8
    })
    expect(refreshFuelingAfterSymptom).not.toHaveBeenCalled()
  })

  it.each([true, false])('asks before it changes or deletes an event: %s', async (required) => {
    const tools = journeyTools(userId, 'UTC', { aiRequireToolApproval: required } as any)
    for (const tool of [tools.update_wellness_event, tools.delete_wellness_event]) {
      expect(await (tool as any).needsApproval()).toBe(required)
    }
  })

  describe('times without an offset', () => {
    const tools = journeyTools(userId, 'America/Los_Angeles', {
      aiRequireToolApproval: false
    } as any)
    const options = { toolCallId: '1', messages: [], context: {} }
    const record = (timestamp: string) =>
      tools.record_wellness_event.execute!(
        { timestamp, event_type: 'SYMPTOM', category: 'FATIGUE', severity: 5 } as any,
        options
      )

    beforeEach(() => {
      vi.mocked(journeyService.recordEvent).mockResolvedValue({ event: { id: 'e1' } } as any)
      vi.mocked(prisma.athleteJourneyEvent.findUnique).mockResolvedValue({
        id: 'e1',
        timestamp: new Date('2026-07-15T18:00:00Z')
      } as any)
      vi.mocked(prisma.athleteJourneyEvent.update).mockResolvedValue({ id: 'e1' } as any)
    })

    it.each([
      ['2026-07-15T09:00:00', '2026-07-15T16:00:00.000Z'],
      ['2026-07-15 09:00', '2026-07-15T16:00:00.000Z'],
      ['2026-07-15', '2026-07-15T19:00:00.000Z'],
      ['2026-07-15T09:00:00+02:00', '2026-07-15T07:00:00.000Z']
    ])('reads %s in the time zone of the athlete', async (value, expected) => {
      await record(value)
      expect(vi.mocked(journeyService.recordEvent).mock.lastCall![0].timestamp).toEqual(
        new Date(expected)
      )

      await tools.update_wellness_event.execute!({ id: 'e1', timestamp: value }, options)
      expect(vi.mocked(prisma.athleteJourneyEvent.update).mock.lastCall![0].data.timestamp).toEqual(
        new Date(expected)
      )
    })

    it('saves nothing for a time it cannot read', async () => {
      const invalid = await record('this morning')
      expect(isWriteRefusal(invalid)).toBe(true)
      expect(
        isWriteRefusal(
          await tools.update_wellness_event.execute!(
            { id: 'e1', timestamp: 'this morning' },
            options
          )
        )
      ).toBe(true)
      expect(invalid).toMatchObject({
        error: expect.stringContaining('not a time')
      })
      expect(journeyService.recordEvent).not.toHaveBeenCalled()
    })
  })

  describe('an event on a day that has not begun', () => {
    const options = { toolCallId: '1', messages: [], context: {} }
    const tools = () => journeyTools(userId, 'UTC', { aiRequireToolApproval: false } as any)
    const stored = { id: 'e1', timestamp: new Date('2026-08-02T10:00:42Z') }

    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-07-28T12:00:00Z'))
      vi.mocked(prisma.athleteJourneyEvent.findUnique).mockResolvedValue(stored as any)
      vi.mocked(prisma.athleteJourneyEvent.update).mockResolvedValue(stored as any)
    })

    it('is not recorded', async () => {
      const event = { event_type: 'SYMPTOM', category: 'FATIGUE', severity: 5 }
      const result = await tools().record_wellness_event.execute(
        { ...event, timestamp: '2026-07-30T09:00:00Z' } as any,
        options
      )
      expect(result).toMatchObject({ error: expect.stringContaining('future day') })
      expect(journeyService.recordEvent).not.toHaveBeenCalled()
    })

    it('is no target for a move, but its other fields can be corrected', async () => {
      const update = (changes: object) =>
        tools().update_wellness_event.execute({ id: 'e1', ...changes } as any, options)
      expect(await update({ timestamp: '2026-07-30' })).toHaveProperty('error')
      expect(prisma.athleteJourneyEvent.update).not.toHaveBeenCalled()
      await update({ severity: 3 })
      expect(prisma.athleteJourneyEvent.update).toHaveBeenCalledOnce()
    })
  })

  it('stores the new explanation of a corrected event', async () => {
    const existing = {
      id: 'e1',
      timestamp: new Date('2026-07-15T18:00:00Z'),
      category: 'DIZZINESS',
      eventType: 'SYMPTOM'
    }
    vi.mocked(prisma.athleteJourneyEvent.findUnique).mockResolvedValue(existing as any)
    vi.mocked(prisma.athleteJourneyEvent.update).mockResolvedValue(existing as any)
    vi.mocked(reexplainedFields).mockResolvedValue({
      data: { metabolicSnapshot: { glycogenLevel: 80 }, suspectedTriggerId: null },
      analysis: '',
      remediation: ''
    })
    const tools = journeyTools(userId, 'UTC', { aiRequireToolApproval: false } as any)

    await (tools.update_wellness_event.execute as any)({ id: 'e1', timestamp: '08:00' })

    expect(prisma.athleteJourneyEvent.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          metabolicSnapshot: { glycogenLevel: 80 },
          suspectedTriggerId: null
        })
      })
    )
  })

  it('keeps a time that was corrected while a severity edit was running', async () => {
    const read = {
      id: 'e1',
      timestamp: new Date('2026-07-15T08:00:00Z'),
      category: 'DIZZINESS',
      eventType: 'SYMPTOM',
      severity: 3
    }
    const stored = { ...read, timestamp: new Date('2026-07-15T14:00:00Z') }
    vi.mocked(reexplainedFields).mockResolvedValue(null)
    vi.mocked(prisma.athleteJourneyEvent.findUnique)
      .mockResolvedValueOnce(read as any)
      .mockResolvedValue({ ...stored } as any)
    vi.mocked(prisma.athleteJourneyEvent.update).mockImplementation((async ({
      where,
      data
    }: any) => {
      if (where.timestamp && where.timestamp.getTime() !== stored.timestamp.getTime()) {
        throw Object.assign(new Error('No record'), { code: 'P2025' })
      }
      return Object.assign(stored, data)
    }) as any)
    const tools = journeyTools(userId, 'UTC', { aiRequireToolApproval: false } as any)

    const result = await (tools.update_wellness_event.execute as any)({ id: 'e1', severity: 8 })

    expect(result.event).toMatchObject({
      severity: 8,
      timestamp: new Date('2026-07-15T14:00:00Z')
    })
    expect(vi.mocked(prisma.athleteJourneyEvent.update).mock.lastCall![0].data).not.toHaveProperty(
      'timestamp'
    )
  })
})
