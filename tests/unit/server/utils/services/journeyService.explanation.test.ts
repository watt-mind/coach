import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  journeyService,
  reexplainedFields
} from '../../../../../server/utils/services/journeyService'
import {
  changesFueling,
  resolveFuelingOverrideFromEvents
} from '../../../../../server/utils/services/remediationService'
import { metabolicService } from '../../../../../server/utils/services/metabolicService'
import { prisma } from '../../../../../server/utils/db'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: { workout: { findMany: vi.fn() } }
}))
vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../server/utils/date')>()),
  getUserTimezone: async () => 'UTC'
}))
vi.mock('../../../../../server/utils/services/metabolicService', () => ({
  metabolicService: { getMetabolicStateForDate: vi.fn(), getDailyTimeline: vi.fn() }
}))
vi.mock('../../../../../server/utils/nutrition/refresh-stored-fueling', () => ({
  refreshStoredFuelingPlans: vi.fn()
}))

const at = (hour: string) => new Date(`2026-07-21T${hour}:00:00Z`)

describe('the explanation of a wellness event', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.workout.findMany).mockResolvedValue([])
    vi.mocked(metabolicService.getMetabolicStateForDate).mockResolvedValue({
      startingGlycogen: 60,
      startingFluid: 0
    } as any)
    vi.mocked(metabolicService.getDailyTimeline).mockResolvedValue({
      points: [
        { timestamp: at('07').getTime(), level: 80, fluidDeficit: 0 },
        { timestamp: at('17').getTime(), level: 10, fluidDeficit: 0 }
      ]
    } as any)
  })

  const dizzy = { timestamp: at('18'), category: 'DIZZINESS', eventType: 'SYMPTOM' } as const

  it('follows a corrected time', async () => {
    const result = await reexplainedFields('user-1', dizzy, { ...dizzy, timestamp: at('08') })

    expect(result?.data.metabolicSnapshot.glycogenLevel).toBe(80)
    expect(result?.data.suspectedTriggerId).toBeNull()
  })

  it('stays when neither the time nor the kind changes', async () => {
    await expect(reexplainedFields('user-1', dizzy, { ...dizzy })).resolves.toBeNull()
    expect(metabolicService.getDailyTimeline).not.toHaveBeenCalled()
  })

  it.each([
    ['SYMPTOM', /glycogen tank was very low/],
    ['WELLNESS_CHECK', /^$/],
    ['RECOVERY_NOTE', /^$/]
  ] as const)('explains FATIGUE of the type %s as its kind', async (eventType, analysis) => {
    const result = await journeyService.explainEvent('user-1', {
      timestamp: at('18'),
      category: 'FATIGUE',
      eventType
    })

    expect(result.analysis).toMatch(analysis)
  })
})

describe('what changes the fueling', () => {
  const event = (category: any, eventType: string, hour: string) => ({
    category,
    eventType,
    severity: 8,
    timestamp: at(hour)
  })

  it.each(['WELLNESS_CHECK', 'RECOVERY_NOTE'])('is not FATIGUE of the type %s', (eventType) => {
    const other = event('FATIGUE', eventType, '12')

    expect(changesFueling(other)).toBe(false)
    expect(resolveFuelingOverrideFromEvents([other], at('13'))).toBeNull()
    expect(
      resolveFuelingOverrideFromEvents([event('GI_DISTRESS', 'SYMPTOM', '08'), other], at('13'))
        ?.strategy
    ).toBe('LOW_FIBER_LIQUID')
  })

  it('is soreness but no injury, which stops the training', () => {
    expect(changesFueling(event('MUSCLE_PAIN', 'SYMPTOM', '12') as any)).toBe(true)
    expect(changesFueling(event('MUSCLE_PAIN', 'WELLNESS_CHECK', '12') as any)).toBe(false)
  })

  it('is real fatigue', () => {
    expect(
      resolveFuelingOverrideFromEvents([event('FATIGUE', 'SYMPTOM', '12')], at('13'))
        ?.carbAdjustment
    ).toBe(1.25)
  })
})
