import { describe, expect, it } from 'vitest'
import {
  decideImport,
  type ImportDecision
} from '../../../../server/utils/canonical-planned-workout-write'
import { computeStructuredWorkoutHash } from '../../../../server/utils/planned-workout-structure-sync'

const at = (minute: number) => new Date(Date.UTC(2026, 11, 1, 10, minute))
const steps = (...durations: number[]) => ({
  steps: durations.map((durationSeconds) => ({ type: 'Active', durationSeconds }))
})
const gym = { steps: [], exercises: [{ name: 'Squat' }] }

/** The event that was seen last, at 10:00. */
const seen = {
  id: 1,
  type: 'Ride',
  name: 'Ride',
  description: '- 60m',
  moving_time: 3600,
  icu_training_load: 50,
  updated: at(0).toISOString()
}

const imported = {
  externalId: '1',
  type: 'Ride',
  title: 'Ride',
  durationSec: 3600,
  tss: 50,
  structuredWorkout: steps(3600),
  structureHash: computeStructuredWorkoutHash(steps(3600)),
  remoteStructureHash: computeStructuredWorkoutHash(steps(3600)),
  lastStructureEditSource: 'REMOTE_IMPORT',
  lastStructureEditedAt: at(0),
  lastRemoteStructureSeenAt: at(0),
  syncStatus: 'SYNCED',
  modifiedLocally: false,
  syncConflict: false,
  completed: false,
  rawJson: seen
}
const local = { structuredWorkout: steps(1800, 1800), structureHash: 'local' }
const published = {
  ...imported,
  ...local,
  lastStructureEditSource: 'PUBLISH',
  lastStructurePublishedAt: at(0),
  lastSyncedAt: at(0)
}
const edited = {
  ...imported,
  ...local,
  lastStructureEditSource: 'USER',
  lastStructureEditedAt: at(1),
  modifiedLocally: true,
  syncStatus: 'PENDING'
}
const moved = {
  ...imported,
  structuredWorkout: null,
  structureHash: null,
  lastStructureEditSource: null,
  modifiedLocally: true,
  syncStatus: 'PENDING'
}
const states: Record<string, any> = {
  imported,
  published,
  edited,
  'edited, no steps left': { ...edited, structuredWorkout: null, structureHash: null },
  'moved, never had steps': moved,
  'shortened, never had steps': { ...moved, durationSec: 2700 },
  'shortened as there, never had steps': { ...moved, durationSec: 3000 },
  'edit conflict': { ...edited, syncConflict: true },
  'published conflict': { ...published, syncConflict: true },
  'false conflict of an untouched import': { ...imported, syncConflict: true },
  completed: { ...imported, ...local, completed: true }
}

const later = { updated: at(5).toISOString() }
const event = (fields: any, structuredWorkout: unknown) => {
  const rawJson: any = { ...seen, ...later, ...fields }
  return {
    externalId: '1',
    type: rawJson.type,
    title: rawJson.name,
    durationSec: rawJson.moving_time,
    structuredWorkout,
    rawJson
  }
}
const newSteps = { description: '- 50m', moving_time: 3000, workout_doc: steps(3000) }
const noSteps = { description: 'Free ride', moving_time: 1800, workout_doc: { steps: [] } }
const events: Record<string, any> = {
  same: event({ updated: seen.updated }, steps(3600)),
  older: event({ ...newSteps, updated: at(-5).toISOString() }, steps(3000)),
  renamed: event({ name: 'Renamed' }, steps(3600)),
  'load only': event({ icu_training_load: 80, updated: seen.updated }, steps(3600)),
  'new steps': event(newSteps, steps(3000)),
  'new steps, no time': event({ ...newSteps, updated: undefined }, steps(3000)),
  'steps removed': event(noSteps, { steps: [] }),
  'steps removed, no time': event({ ...noSteps, updated: undefined }, { steps: [] }),
  'steps left out': event({ description: 'Free ride' }, undefined),
  'now a run': event({ ...noSteps, type: 'Run' }, { steps: [] })
}

const _ = 'nothing_changed'
const L = 'keep_local'
const R = 'take_remote'
const C = 'conflict'
const names = Object.keys(events)
const table: Record<string, ImportDecision[]> = {
  // same, older, renamed, load only, new steps (no time), removed (no time), left out, now a run
  imported: [L, _, L, L, R, R, R, R, L, R],
  published: [_, _, L, L, R, C, R, C, L, R],
  edited: [L, _, L, L, C, C, C, C, L, C],
  'edited, no steps left': [L, _, L, L, C, C, L, L, L, L],
  'moved, never had steps': [L, _, L, L, R, R, L, L, L, L],
  'shortened, never had steps': [L, _, L, L, C, C, L, L, L, L],
  'shortened as there, never had steps': [L, _, L, L, R, R, L, L, L, L],
  'edit conflict': [L, _, L, L, C, C, C, C, L, C],
  'published conflict': [_, _, L, L, C, C, C, C, L, C],
  'false conflict of an untouched import': [L, _, L, L, R, R, R, R, L, R],
  completed: [L, _, L, L, R, R, R, R, L, R]
}

describe('decideImport', () => {
  it.each(Object.entries(table))('%s', (state, decisions) => {
    const actual = names.map((name) => [name, decideImport(states[state], events[name])])
    expect(Object.fromEntries(actual)).toEqual(
      Object.fromEntries(names.map((name, index) => [name, decisions[index]]))
    )
  })
  const asGym = (state: any) => ({
    ...state,
    type: 'WeightTraining',
    structuredWorkout: gym,
    rawJson: { ...seen, type: 'WeightTraining', description: '3 x Squat' }
  })
  const gymEvent = { type: 'WeightTraining', description: '3 x Squat' }
  const run = { type: 'Run', description: 'Easy run' }
  it.each<[string, any, any, ImportDecision]>([
    ['published gym, renamed', published, event({ ...gymEvent, name: 'Legs' }, undefined), L],
    ['published gym, new text', published, event({ ...gymEvent, description: 'x' }, undefined), L],
    ['published gym, now a run', published, event(run, { steps: [] }), R],
    ['published gym, now a run without a document', published, event(run, undefined), R],
    ['published gym, now a run, no time', published, event({ ...run, updated: 0 }, undefined), C],
    ['published gym, now unnamed', published, event({ ...run, type: 'Workout' }, undefined), L],
    ['edited gym, now a run', edited, event(run, { steps: [] }), C]
  ])('%s', (_name, state, incoming, decision) => {
    expect(decideImport(asGym(state), incoming)).toBe(decision)
  })

  it('leaves new steps of the old sport to the athlete', () => {
    const run = { ...moved, type: 'Run', lastStructureEditSource: 'AI' }
    expect(decideImport({ ...run, durationSec: 3000 }, events['new steps'])).toBe(C)
  })
})
