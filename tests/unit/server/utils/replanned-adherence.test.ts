import { Prisma } from '@prisma/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { writeCanonicalPlannedWorkoutStructure } from '../../../../server/utils/canonical-planned-workout-write'
import { prisma } from '../../../../server/utils/db'
import { discardAdherenceIfReplanned } from '../../../../server/utils/outdated-adherence'

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    plannedWorkout: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    planAdherence: { deleteMany: vi.fn() }
  }
}))

const before: any = {
  type: 'Ride',
  durationSec: 600,
  tss: 10,
  workIntensity: 0.6,
  distanceMeters: null,
  structuredWorkout: { steps: [{ durationSeconds: 600, power: { value: 0.6 } }] }
}
const discarded = () => vi.mocked(prisma.planAdherence.deleteMany).mock.calls

describe('the comparisons with a planned workout', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each([
    ['duration', { durationSec: 900 }],
    ['load', { tss: null }],
    ['sport', { type: 'Run' }],
    ['steps', { structuredWorkout: { steps: [{ durationSeconds: 900 }] } }],
    ['removed steps', { structuredWorkout: Prisma.JsonNull }]
  ])('go when the plan gets another %s', async (_name, written) => {
    await discardAdherenceIfReplanned(before, 'p1', written)
    expect(discarded()).toEqual([[{ where: { plannedWorkoutId: 'p1' } }]])
  })

  it('stay when only the title, the day or the messages change', async () => {
    await discardAdherenceIfReplanned(before, 'p1', {
      title: 'Other',
      date: new Date(),
      durationSec: 600,
      distanceMeters: undefined,
      structuredWorkout: { ...before.structuredWorkout, messages: [{ text: 'Go' }] }
    })
    expect(discarded()).toEqual([])
  })

  it('go once a new structure is saved, not when a newer job replaced it', async () => {
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue(before)
    const write = () =>
      writeCanonicalPlannedWorkoutStructure({
        plannedWorkoutId: 'p1',
        source: 'AI_GENERATION',
        structure: { steps: [{ type: 'Active', durationSeconds: 1200, power: { value: 0.7 } }] },
        expectedGenerationRevision: 1
      })

    vi.mocked(prisma.plannedWorkout.updateMany).mockResolvedValue({ count: 0 })
    await write()
    expect(discarded()).toEqual([])

    vi.mocked(prisma.plannedWorkout.updateMany).mockResolvedValue({ count: 1 })
    await write()
    expect(discarded()).toHaveLength(1)
  })
})
