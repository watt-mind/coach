import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ findUnique: vi.fn(), update: vi.fn() }))

vi.mock('../../../../server/utils/db', () => ({
  prisma: { plannedWorkout: { findUnique: h.findUnique, update: h.update } }
}))
vi.mock('../../../../server/utils/outdated-adherence', () => ({
  discardAdherenceIfReplanned: vi.fn()
}))

const { buildIntervalsImportPersistenceFields, writeCanonicalPlannedWorkoutStructure } =
  await import('../../../../server/utils/canonical-planned-workout-write')

const { architectWorkoutWrite } = await import('../../../../server/utils/plans/architect-workout')

const ride = (
  durationSeconds: number,
  name = 'Steady',
  power: object = { value: 0.8, units: '%' }
) => ({
  steps: [{ type: 'Active', name, durationSeconds, power }]
})
const refs = {
  ftp: 250,
  lthr: 0,
  maxHr: 0,
  thresholdPace: 0,
  powerZones: [
    { min: 0, max: 174 },
    { min: 175, max: 225 }
  ]
}

/** Edits an hour at 80% FTP, which comes to 64 TSS. */
async function edit(
  tss: number,
  next: unknown,
  options = {},
  previous: unknown = ride(3600),
  rawJson: unknown = {}
) {
  h.findUnique.mockResolvedValue({
    type: 'Ride',
    durationSec: 3600,
    tss,
    workIntensity: 0.8,
    structuredWorkout: previous,
    rawJson
  })
  await writeCanonicalPlannedWorkoutStructure({
    plannedWorkoutId: 'pw-1',
    source: 'MANUAL_EDIT',
    incrementRevision: false,
    refs,
    structure: next,
    ...options
  })
  return h.update.mock.lastCall![0].data.tss
}

describe('the load of a planned session after an edit of its steps', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.update.mockResolvedValue({ id: 'pw-1' })
  })

  it('stays when it was set by hand', async () => {
    expect(await edit(85, ride(3600, 'Renamed'))).toBe(85)
    expect(await edit(85, ride(1800))).toBe(85)
  })

  it('scales with an edit by the AI', async () => {
    expect(await edit(85, ride(1800), { handSetLoad: 'scale' })).toBe(43)
  })

  it('follows the steps when it was calculated, with or without the zones', async () => {
    expect(await edit(64, ride(1800))).toBe(32)
    const zone = { value: 2, units: 'power_zone' }
    expect(await edit(64, ride(1800, 'Z2', zone), {}, ride(3600, 'Z2', zone))).toBe(32)
    expect(await edit(42, ride(1800, 'Z2', zone), {}, ride(3600, 'Z2', zone))).toBe(32)
  })

  it('follows the steps when Intervals.icu calculated it', async () => {
    const event = { id: 1, icu_training_load: 67 }
    expect(await edit(67, ride(1800), {}, ride(3600), event)).toBe(32)
    expect(await edit(85, ride(1800), {}, ride(3600), event)).toBe(85)
    // Marked as chosen, though it is the same number (CW-1538)
    expect(await edit(67, ride(1800), {}, { ...ride(3600), isLoadHandSet: true }, event)).toBe(67)
  })

  it('is calculated when asked for, and when there were no steps before', async () => {
    expect(await edit(85, ride(3600), { handSetLoad: 'recalculate' })).toBe(64)
    expect(await edit(85, ride(3600), {}, null)).toBe(64)
  })

  it('is the one that the caller gives', async () => {
    expect(await edit(85, ride(3600), { extra: { tss: 70 } })).toBe(70)
  })
})

describe('a load entered before there were steps', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.update.mockResolvedValue({ id: 'pw-1' })
  })

  it.each([0, 40])(
    'keeps %i TSS entered in the plan editor through the first generated steps',
    async (tss) => {
      const session = {
        type: 'Ride',
        title: 'Ride',
        category: 'Workout',
        durationSec: 3600,
        structuredWorkout: null
      }
      const before = { ...session, tss: 30, rawJson: { id: 8 } }
      const { fields } = architectWorkoutWrite({ ...session, tss }, before, [], true)

      expect(await edit(tss, ride(3600), { source: 'AI_GENERATION' }, null, fields.rawJson)).toBe(
        tss
      )
      expect(fields.rawJson).toEqual({ id: 8, coachWattsEnteredLoad: tss })
      const added = architectWorkoutWrite(
        { ...session, tss, structuredWorkout: ride(3600) },
        fields,
        [],
        true
      )
      expect(added.fields.structuredWorkout.isLoadHandSet).toBe(true)
      const removed = architectWorkoutWrite({ ...session, tss }, added.fields, [], true)
      expect(removed.fields.rawJson).toEqual({ coachWattsEnteredLoad: tss })
      const cleared = architectWorkoutWrite({ ...session, tss: null }, fields, [], true)
      expect(cleared.fields.rawJson).toEqual({ id: 8 })
    }
  )

  it('is not replaced by the first generated steps', async () => {
    const first = { source: 'AI_GENERATION' }
    expect(await edit(40, ride(3600), first, null, { coachWattsEnteredLoad: 40 })).toBe(40)
    expect(h.update.mock.lastCall![0].data.structuredWorkout.isLoadHandSet).toBe(true)
    expect(await edit(40, ride(3600), first, null)).toBe(64)
  })

  it('counts only while the session has this load', async () => {
    const first = { source: 'AI_GENERATION' }
    expect(await edit(55, ride(3600), first, null, { coachWattsEnteredLoad: 40 })).toBe(64)
  })

  it('stays marked when Intervals.icu sends its event', () => {
    const existingRecord = {
      type: 'Ride',
      tss: 40,
      durationSec: 3600,
      rawJson: { coachWattsEnteredLoad: 40 }
    }
    const event = { id: 5, name: 'Ride', type: 'Ride', icu_training_load: 40 }
    const { rawJson } = buildIntervalsImportPersistenceFields({
      existingRecord,
      normalizedPlanned: { externalId: '5', type: 'Ride', tss: 40, rawJson: event },
      sportSettings: null,
      seenAt: new Date()
    })
    expect(rawJson).toMatchObject({ id: 5, coachWattsEnteredLoad: 40 })
  })
})
