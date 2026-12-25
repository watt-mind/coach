import { beforeEach, describe, expect, it, vi } from 'vitest'
import { wellnessTools } from '../../../../../server/utils/ai-tools/wellness'
import { prisma } from '../../../../../server/utils/db'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    wellness: {
      findMany: vi.fn()
    }
  }
}))

describe('wellnessTools', () => {
  const userId = 'user-1'
  const tools = wellnessTools(userId, 'UTC')

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('derives sleep hours from sleepSecs when sleepHours is null', async () => {
    vi.mocked(prisma.wellness.findMany).mockResolvedValue([
      {
        id: 'w-garmin',
        date: new Date('2026-04-02T00:00:00.000Z'),
        recoveryScore: 80,
        hrv: 62,
        restingHr: 48,
        sleepHours: null,
        sleepSecs: 27000,
        sleepScore: 84,
        spO2: 98,
        readiness: 82,
        fatigue: 2,
        soreness: 2,
        stress: 2,
        mood: 4
      },
      {
        id: 'w-explicit',
        date: new Date('2026-04-01T00:00:00.000Z'),
        recoveryScore: 75,
        hrv: 58,
        restingHr: 50,
        sleepHours: 6.8,
        sleepSecs: 27000,
        sleepScore: 78,
        spO2: null,
        readiness: null,
        fatigue: null,
        soreness: null,
        stress: null,
        mood: null
      }
    ] as any)

    const result: any = await tools.get_wellness_metrics.execute!(
      { start_date: '2026-04-01', end_date: '2026-04-02' },
      { toolCallId: '1', messages: [], context: {} }
    )

    expect(prisma.wellness.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          sleepHours: true,
          sleepSecs: true
        })
      })
    )
    expect(result.metrics[0].sleep.hours).toBe(7.5)
    expect(result.metrics[1].sleep.hours).toBe(6.8)
  })
})
