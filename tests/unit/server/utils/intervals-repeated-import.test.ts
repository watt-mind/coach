import { Prisma } from '@prisma/client'
import { beforeEach, describe, expect, it } from 'vitest'
import { persistIntervalsPlannedWorkoutImport } from '../../../../server/utils/canonical-planned-workout-write'
import { normalizeIntervalsPlannedWorkout } from '../../../../server/utils/intervals'
import {
  buildStructureClearFields,
  buildStructureEditFields
} from '../../../../server/utils/planned-workout-structure-sync'
import { createZoneProfileSnapshot } from '../../../../shared/structured-workout-contract'

const sportSettings = { ftp: 250, lthr: 170 }
let row: any
let clock = 0

const isNull = (value: unknown) => value === Prisma.DbNull || value === Prisma.JsonNull

/** Saves like the database: undefined changes nothing, and JSON loses what it cannot hold. */
function save(data: Record<string, any>) {
  row ??= { structureRevision: 0 }
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined) continue
    if (isNull(value)) row[key] = null
    else if (value?.increment) row[key] = (row[key] ?? 0) + value.increment
    else if (value && typeof value === 'object' && !(value instanceof Date))
      row[key] = JSON.parse(JSON.stringify(value))
    else row[key] = value
  }
}

const client: any = {
  $queryRaw: async () => [],
  plannedWorkout: {
    findUnique: async () => row,
    upsert: async ({ create, update }: any) => save(row ? update : create)
  }
}

async function sync(event: any, settings: any = sportSettings) {
  const normalizedPlanned = normalizeIntervalsPlannedWorkout(
    structuredClone(event),
    'user-1',
    createZoneProfileSnapshot(settings)
  )
  await persistIntervalsPlannedWorkoutImport(client, {
    userId: 'user-1',
    existingRecord: row,
    normalizedPlanned,
    sportSettings: settings,
    seenAt: new Date(Date.UTC(2026, 11, 1) + ++clock * 60_000)
  })
}

const snapshot = () => {
  const { lastRemoteStructureSeenAt: _seen, ...rest } = row
  return structuredClone(rest)
}
const steps = (...durations: number[]) =>
  durations.map((duration) => ({ duration, power: { value: 90, units: '%ftp' } }))
const ride = (fields: any = {}) => ({
  id: 11,
  category: 'WORKOUT',
  type: 'Ride',
  name: 'Intervals',
  start_date_local: '2026-12-02T06:00:00',
  description: '- 15m 90%\n- 15m 90%',
  moving_time: 1800,
  icu_training_load: 40,
  workout_doc: { steps: steps(900, 900) },
  ...fields
})
const edit = (structure: any, source: 'USER' | 'AI') =>
  save(
    buildStructureEditFields(structure, source, new Date(Date.UTC(2026, 11, 1) + ++clock * 60_000))
  )
const local = { steps: [{ type: 'Active', durationSeconds: 1800, power: { value: 0.6 } }] }

beforeEach(() => {
  row = undefined
})

describe('repeated import of a planned workout', () => {
  it.each([
    ['with steps', ride()],
    ['without steps', ride({ workout_doc: {}, description: 'Easy' })],
    ['without a structure', ride({ workout_doc: undefined, description: 'Easy' })]
  ])('changes nothing for a session %s', async (_name, event) => {
    await sync(event)
    const first = snapshot()
    await sync(event)
    await sync(event)
    expect(snapshot()).toEqual(first)
    expect(row.syncConflict ?? false).toBe(false)
  })

  it('keeps a load that was edited here while the event is unchanged', async () => {
    await sync(ride())
    save({ tss: 80, modifiedLocally: true })
    await sync(ride())
    expect(row).toMatchObject({ tss: 80, syncConflict: false })
  })

  it('takes a later remote change of an untouched session', async () => {
    await sync(ride())
    await sync(ride({ moving_time: 1200, workout_doc: { steps: steps(1200) } }))
    expect(row).toMatchObject({ durationSec: 1200, syncConflict: false })
    expect(row.structuredWorkout.steps).toHaveLength(1)
  })

  it.each([
    ['the same steps', ride()],
    ['new steps', ride({ moving_time: 1200, workout_doc: { steps: steps(1200) } })]
  ])('clears a false conflict of an untouched session with %s', async (_name, event) => {
    await sync(ride())
    save({ syncConflict: true, pendingRemoteStructuredWorkout: { steps: steps(900) } })
    await sync(event)
    expect(row).toMatchObject({ syncConflict: false, pendingRemoteStructuredWorkout: null })
  })

  it.each(['USER', 'AI'] as const)(
    'keeps an edit by %s, and conflicts only when both changed',
    async (source) => {
      await sync(ride())
      edit(local, source)
      await sync(ride())
      expect(row).toMatchObject({ structuredWorkout: local, syncConflict: false })

      const changed = ride({ moving_time: 2400, workout_doc: { steps: steps(1200, 1200) } })
      await sync(changed)
      expect(row).toMatchObject({ structuredWorkout: local, syncConflict: true })
      // The conflict is still open at the next sync.
      await sync(changed)
      expect(row).toMatchObject({ structuredWorkout: local, syncConflict: true })
      expect(row.pendingRemoteStructuredWorkout.steps).toHaveLength(2)
    }
  )

  it('does not reopen a completed session', async () => {
    await sync(ride())
    expect(row.completed).toBe(false)
    save({ completed: true })
    await sync(ride())
    await sync(ride({ name: 'Renamed' }))
    expect(row).toMatchObject({ completed: true, title: 'Renamed' })
  })
})

describe('steps removed in Intervals.icu', () => {
  const easy = (fields: any = {}) =>
    ride({
      name: 'Easy',
      description: 'Easy spin',
      moving_time: 1500,
      icu_training_load: 20,
      ...fields
    })

  it.each([
    ['an empty list', { steps: [] }],
    ['an empty document', {}],
    ['no document', null]
  ])('removes them here for %s', async (_name, workout_doc) => {
    await sync(ride())
    await sync(easy({ workout_doc }))
    expect(row).toMatchObject({
      title: 'Easy',
      durationSec: 1500,
      tss: 20,
      structuredWorkout: null,
      structureHash: null,
      syncConflict: false
    })
    const first = snapshot()
    await sync(easy({ workout_doc }))
    expect(snapshot()).toEqual(first)

    await sync(ride())
    expect(row.structuredWorkout.steps).toHaveLength(2)
  })

  it.each([
    ['the answer leaves the steps out', easy({ workout_doc: undefined })],
    ['the text of the steps is unchanged', ride({ workout_doc: null })],
    ['the answer has no text', ride({ workout_doc: null, description: undefined })]
  ])('keeps them when %s', async (_name, event) => {
    await sync(ride())
    await sync(event)
    await sync(event)
    expect(row.structuredWorkout.steps).toHaveLength(2)
  })

  it('keeps steps that did not come from an import or were edited here', async () => {
    const removed = easy({ workout_doc: { steps: [] } })
    for (const change of [
      () => edit(local, 'AI'),
      () => edit(local, 'USER'),
      () => save({ lastStructureEditSource: 'PUBLISH' }),
      () => save({ lastStructureEditSource: null }),
      () => save({ modifiedLocally: true })
    ]) {
      row = undefined
      await sync(ride())
      change()
      const { structuredWorkout } = snapshot()
      await sync(removed)
      await sync(removed)
      expect(row.structuredWorkout).toEqual(structuredWorkout)
    }
  })

  it('keeps the exercises of a gym session', async () => {
    await sync(ride())
    save({
      type: 'WeightTraining',
      structuredWorkout: { steps: [], exercises: [{ name: 'Squat' }] }
    })
    await sync(easy({ type: 'WeightTraining', workout_doc: null }))
    expect(row.structuredWorkout.exercises).toHaveLength(1)
  })
})

describe('an accepted rest day', () => {
  const original = ride({ moving_time: 5400, workout_doc: { steps: steps(5400) } })
  /** Without a duration, publishing leaves that of the old session on the event. */
  const published = (fields: any = {}) =>
    ride({
      type: 'Other',
      name: 'Rest Day',
      description: 'Sleep well\n\n[CoachWatts]',
      moving_time: 5400,
      workout_doc: {},
      ...fields
    })
  const accept = () =>
    save({
      title: 'Rest Day',
      type: 'Rest',
      durationSec: 0,
      tss: 0,
      description: 'Sleep well',
      modifiedLocally: true,
      syncStatus: 'PENDING',
      ...buildStructureClearFields()
    })
  const rest = { type: 'Rest', title: 'Rest Day', durationSec: 0, tss: 0, structuredWorkout: null }

  beforeEach(async () => {
    await sync(original)
    accept()
  })

  it.each([
    ['is not published yet', original],
    ['came back with the old duration', published()],
    ['came back without a duration', published({ moving_time: null, icu_training_load: null })]
  ])('stays one when it %s', async (_name, event) => {
    await sync(event)
    const first = snapshot()
    expect(row).toMatchObject(rest)
    await sync(event)
    expect(snapshot()).toEqual(first)
  })

  it('stays one when its text reads as steps', async () => {
    save({ description: '- 10m stretching' })
    const event = published({
      description: '- 10m stretching\n\n[CoachWatts]',
      workout_doc: { steps: steps(600) }
    })
    await sync(event)
    await sync(event)
    expect(row).toMatchObject(rest)
  })

  it.each([
    ['another sport', { type: 'Run', name: 'Rest Day' }],
    ['another title', { name: 'Yoga' }],
    ['another duration', { moving_time: 3000 }],
    ['new steps', { description: '- 50m 70%', workout_doc: { steps: steps(3000) } }]
  ])('gives way to a session with %s', async (_name, fields) => {
    await sync(published())
    await sync(published(fields))
    expect(row.type).toBe((fields as any).type ?? 'Other')
    expect(row.durationSec).toBeGreaterThan(0)
  })
})

describe('edits that wait for publication', () => {
  /** An edit whose publication has not succeeded yet. */
  const pending = (fields: any) => save({ ...fields, modifiedLocally: true, syncStatus: 'PENDING' })
  const day = (date: number) => new Date(Date.UTC(2026, 11, date))

  it('keeps the new day, title and owner of a session until Intervals.icu has them', async () => {
    const event = ride({ description: 'Easy\n\n[CoachWatts]', workout_doc: {} })
    await sync(event)
    const edits = { date: day(5), startTime: '18:00', title: 'Mine', description: 'New', tss: 55 }
    pending({ ...edits, managedBy: 'USER' })
    await sync(event)
    await sync(event)
    expect(row).toMatchObject({ ...edits, managedBy: 'USER' })
  })

  it('takes only what changed in Intervals.icu', async () => {
    await sync(ride())
    pending({ date: day(5) })
    await sync(ride({ name: 'Renamed' }))
    expect(row).toMatchObject({ date: day(5), title: 'Renamed', syncConflict: false })
    await sync(ride({ name: 'Renamed', start_date_local: '2026-12-08T07:00:00' }))
    expect(row).toMatchObject({ date: day(5), startTime: '07:00' })
  })

  it('keeps our title and time when the same ones changed there', async () => {
    await sync(ride())
    pending({ title: 'Mine', startTime: '18:00' })
    const event = ride({ name: 'Theirs', start_date_local: '2026-12-08T07:00:00' })
    await sync(event)
    await sync(event)
    expect(row).toMatchObject({ title: 'Mine', startTime: '18:00', date: day(8) })
  })

  it('keeps an accepted recommendation whose steps are still being generated', async () => {
    await sync(ride())
    const accepted = { type: 'Run', title: 'Easy run', durationSec: 2400, tss: 25 }
    pending({ ...accepted, ...buildStructureClearFields() })
    await sync(ride())
    expect(row).toMatchObject({ ...accepted, structuredWorkout: null, modifiedLocally: true })
  })

  it('keeps generated steps without a total time that the old steps would match', async () => {
    await sync(ride())
    const generated = { steps: [{ type: 'Active', distance: 8000 }] }
    edit(generated, 'AI')
    await sync(ride())
    expect(row).toMatchObject({ structuredWorkout: generated, syncConflict: false })
  })

  it('keeps a second edit when the last import is older than the first publication', async () => {
    await sync(ride())
    save({ lastSyncedAt: new Date(Date.UTC(2026, 11, 1) + ++clock * 60_000) })
    pending({ date: day(6) })
    await sync(ride({ start_date_local: '2026-12-05T06:00:00' }))
    expect(row.date).toEqual(day(6))
  })

  describe('of a workout without a start time', () => {
    const published = () =>
      save({ syncStatus: 'SYNCED', lastSyncedAt: new Date(Date.UTC(2026, 11, 1)) })

    it('does not take the time that was sent for it as one of the athlete', async () => {
      await sync(ride({ start_date_local: '2026-12-02T10:00:00' }))
      save({ startTime: null })
      published()
      await sync(ride({ start_date_local: '2026-12-09T10:00:00' }))
      expect(row).toMatchObject({ date: day(9), startTime: null })

      await sync(ride({ start_date_local: '2026-12-09T17:30:00' }))
      expect(row.startTime).toBe('17:30')
    })

    it('does not take it from an event that comes back before the publication is recorded', async () => {
      save({ externalId: '11', type: 'Ride', title: 'Intervals', date: day(2), startTime: null })
      save({ durationSec: 1800, modifiedLocally: false, syncStatus: 'PENDING', lastSyncedAt: null })
      await sync(ride({ start_date_local: '2026-12-02T10:00:00' }))
      expect(row.startTime).toBeNull()
    })

    it('keeps a time cleared that Intervals.icu still has', async () => {
      await sync(ride())
      pending({ startTime: null })
      await sync(ride({ start_date_local: '2026-12-02T07:00:00' }))
      expect(row.startTime).toBeNull()
    })
  })

  it('takes the event again once the edit is published', async () => {
    await sync(ride())
    pending({ date: day(5) })
    save({ syncStatus: 'SYNCED' })
    await sync(ride({ start_date_local: '2026-12-09T06:00:00' }))
    expect(row.date).toEqual(day(9))
  })
})

describe('an unchanged event', () => {
  it('does not rewrite the plan of a completed session with new thresholds', async () => {
    await sync(ride())
    save({ completed: true })
    const before = snapshot()
    await sync(ride(), { ...sportSettings, powerZones: [{ min: 0, max: 200, name: 'Z1' }] })
    expect(snapshot()).toEqual(before)
  })

  it('leaves a rest day alone when an answer lacks a field', async () => {
    await sync(ride())
    save({ type: 'Rest', durationSec: 0, modifiedLocally: true, ...buildStructureClearFields() })
    await sync(ride({ description: undefined }))
    expect(row).toMatchObject({ type: 'Rest', durationSec: 0 })
  })
})

it('takes a new duration and load of a session whose steps stay the same', async () => {
  const gym = (fields: any = {}) =>
    ride({
      type: 'WeightTraining',
      description: '- **Squat**\n  - 3 sets x 8 reps',
      workout_doc: null,
      ...fields
    })
  await sync(gym())
  await sync(gym({ moving_time: 2700, icu_training_load: 30 }))
  expect(row).toMatchObject({ durationSec: 2700, tss: 30 })
})
