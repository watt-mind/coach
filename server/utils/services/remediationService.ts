import { prisma } from '../db'
import type { JourneyEventCategory } from '@prisma/client'

/** How long a severe symptom changes the fueling plan. */
export const FUELING_OVERRIDE_MS = 24 * 60 * 60 * 1000

/** The lowest severity that changes the fueling plan. */
const SEVERE_SYMPTOM = 7

const FUELING_CATEGORIES: JourneyEventCategory[] = ['GI_DISTRESS', 'FATIGUE', 'MUSCLE_PAIN']

export function changesFueling(event: { category: JourneyEventCategory; severity: number }) {
  return event.severity >= SEVERE_SYMPTOM && FUELING_CATEGORIES.includes(event.category)
}

export interface FuelingOverride {
  category: JourneyEventCategory
  activeFrom: Date
  activeUntil: Date
  strategy?: string
  carbAdjustment?: number
  notes: string[]
  isRescueProtocol: boolean
}

export const remediationService = {
  /**
   * The fueling override that is active at an instant, or at any time between two instants.
   * The latest severe symptom decides, and counts for 24 hours.
   */
  async getActiveFuelingOverride(
    userId: string,
    from: Date,
    to: Date = from
  ): Promise<FuelingOverride | null> {
    const lookback = new Date(from.getTime() - FUELING_OVERRIDE_MS)

    const severeEvents = await prisma.athleteJourneyEvent.findMany({
      where: {
        userId,
        timestamp: {
          gte: lookback,
          lte: to
        },
        severity: { gte: SEVERE_SYMPTOM },
        category: { in: FUELING_CATEGORIES }
      },
      orderBy: { timestamp: 'desc' }
    })

    if (severeEvents.length === 0) return null

    const mostRecent = severeEvents[0]
    if (!mostRecent) return null

    const notes: string[] = []
    let strategy: string | undefined
    let carbAdjustment: number | undefined
    let isRescueProtocol = false

    if (mostRecent.category === 'GI_DISTRESS') {
      strategy = 'LOW_FIBER_LIQUID'
      isRescueProtocol = true
      notes.push(
        `RESCUE PROTOCOL: Severe GI distress logged recently (Severity ${mostRecent.severity}).`
      )
      notes.push('Switching to low-fiber, liquid-primary fueling for the next 24 hours.')
    } else if (mostRecent.category === 'FATIGUE' || mostRecent.category === 'MUSCLE_PAIN') {
      carbAdjustment = 1.25 // +25% carbs
      notes.push(`RECOVERY BOOST: High fatigue logged (Severity ${mostRecent.severity}).`)
      notes.push('Increasing carbohydrate targets by 25% to prioritize glycogen restoration.')
    }

    return {
      category: mostRecent.category,
      activeFrom: mostRecent.timestamp,
      activeUntil: new Date(mostRecent.timestamp.getTime() + FUELING_OVERRIDE_MS),
      strategy,
      carbAdjustment,
      notes,
      isRescueProtocol
    }
  }
}
