import { describe, expect, it } from 'vitest'
import {
  buildRemoteStructureCreateFields,
  buildRemoteStructureMergeFields,
  buildStructureEditFields,
  buildStructurePublishFields,
  computeStructuredWorkoutHash,
  getStructuredWorkoutStepDurationSec,
  scaleStructureToDuration
} from '../../../../server/utils/planned-workout-structure-sync'

describe('planned workout structure sync helpers', () => {
  it('marks local structure edits as modified locally with a stable hash', () => {
    const structure = { steps: [{ type: 'Active', power: { value: 1.1, units: '%' } }] }

    const fields = buildStructureEditFields(structure, 'USER', new Date('2026-03-06T12:00:00Z'))

    expect(fields.modifiedLocally).toBe(true)
    expect(fields.lastStructureEditSource).toBe('USER')
    expect(fields.structureHash).toBe(computeStructuredWorkoutHash(structure))
  })

  it('marks publishes as clean without clearing the structure hash', () => {
    const structure = { steps: [{ type: 'Active', power: { value: 1.1, units: '%' } }] }

    const fields = buildStructurePublishFields(structure, new Date('2026-03-06T12:00:00Z'))

    expect(fields.modifiedLocally).toBe(false)
    expect(fields.lastStructureEditSource).toBe('PUBLISH')
    expect(fields.structureHash).toBe(computeStructuredWorkoutHash(structure))
  })

  it('rejects remote structure when local unpublished changes exist', () => {
    const local = {
      structuredWorkout: { steps: [{ type: 'Active', power: { value: 1.1, units: '%' } }] },
      modifiedLocally: true,
      lastStructureEditedAt: new Date('2026-03-06T12:00:00Z'),
      lastStructurePublishedAt: new Date('2026-03-06T11:00:00Z'),
      structureHash: 'local-hash'
    }
    const remote = { steps: [{ type: 'Active', power: { value: 0.82, units: '%' } }] }

    const result = buildRemoteStructureMergeFields(local, remote, new Date('2026-03-06T12:30:00Z'))

    expect(result.decision.accept).toBe(false)
    expect(result.fields).not.toHaveProperty('structuredWorkout')
    expect(result.fields.syncConflict).toBe(true)
    expect(result.fields.pendingRemoteStructuredWorkout).toEqual(remote)
  })

  it('accepts remote structure when the local record has no executable structure', () => {
    const local = {
      structuredWorkout: { steps: [], description: 'Text-only workout' },
      modifiedLocally: true,
      lastStructureEditedAt: new Date('2026-03-06T12:00:00Z'),
      lastStructurePublishedAt: null,
      structureHash: 'local-empty-hash'
    }
    const remote = {
      steps: [{ type: 'Active', durationSeconds: 900, power: { value: 0.7, units: '%' } }]
    }

    const result = buildRemoteStructureMergeFields(local, remote, new Date('2026-03-06T12:30:00Z'))

    expect(result.decision.accept).toBe(true)
    expect(result.decision.reason).toBe('local_missing_structure')
    expect(result.fields.structuredWorkout).toEqual(remote)
    expect(result.fields.syncConflict).toBe(false)
  })

  it('accepts remote structure when local steps no longer match planned duration', () => {
    const local = {
      durationSec: 9000,
      structuredWorkout: {
        steps: [
          { type: 'Warmup', durationSeconds: 1200 },
          { type: 'Active', durationSeconds: 1800 },
          { type: 'Cooldown', durationSeconds: 600 }
        ]
      },
      modifiedLocally: true,
      lastStructureEditSource: 'AI',
      lastStructureEditedAt: new Date('2026-03-06T12:00:00Z'),
      lastStructurePublishedAt: null,
      structureHash: 'local-stale-hash'
    }
    const remote = {
      steps: [
        { type: 'Warmup', durationSeconds: 900 },
        { type: 'Active', durationSeconds: 7500 },
        { type: 'Cooldown', durationSeconds: 600 }
      ]
    }

    const result = buildRemoteStructureMergeFields(local, remote, new Date('2026-03-06T12:30:00Z'))

    expect(result.decision.accept).toBe(true)
    expect(result.decision.reason).toBe('local_structure_duration_mismatch')
    expect(result.fields.structuredWorkout).toEqual(remote)
    expect(result.fields.syncConflict).toBe(false)
  })

  it('rejects remote overwrite when a user manual edit causes duration mismatch', () => {
    const local = {
      durationSec: 5400,
      structuredWorkout: {
        steps: [
          { type: 'Warmup', durationSeconds: 600 },
          { type: 'Active', durationSeconds: 3000 },
          { type: 'Cooldown', durationSeconds: 600 }
        ]
      },
      modifiedLocally: true,
      lastStructureEditSource: 'USER',
      lastStructureEditedAt: new Date('2026-03-06T12:00:00Z'),
      lastStructurePublishedAt: null,
      structureHash: 'local-user-edit-hash'
    }
    const remote = {
      steps: [
        { type: 'Warmup', durationSeconds: 900 },
        { type: 'Active', durationSeconds: 7500 },
        { type: 'Cooldown', durationSeconds: 600 }
      ]
    }

    const result = buildRemoteStructureMergeFields(local, remote, new Date('2026-03-06T12:30:00Z'))

    expect(result.decision.accept).toBe(false)
    expect(result.decision.reason).toBe('local_modified')
    expect(result.fields).not.toHaveProperty('structuredWorkout')
  })

  it('accepts remote structure for a clean local record', () => {
    const local = {
      structuredWorkout: { steps: [{ type: 'Active', power: { value: 1.1, units: '%' } }] },
      modifiedLocally: false,
      lastStructureEditedAt: new Date('2026-03-06T10:00:00Z'),
      lastStructurePublishedAt: new Date('2026-03-06T10:00:00Z'),
      structureHash: 'old-hash'
    }
    const remote = { steps: [{ type: 'Active', power: { value: 0.9, units: '%' } }] }

    const result = buildRemoteStructureMergeFields(local, remote, new Date('2026-03-06T12:30:00Z'))

    expect(result.decision.accept).toBe(true)
    expect(result.fields.structuredWorkout).toEqual(remote)
    expect(result.fields.modifiedLocally).toBe(false)
    expect(result.fields.lastStructureEditSource).toBe('REMOTE_IMPORT')
  })

  it('initializes metadata for remote-created records', () => {
    const structure = { steps: [{ type: 'Warmup', power: { value: 0.6, units: '%' } }] }
    const fields = buildRemoteStructureCreateFields(structure, new Date('2026-03-06T12:00:00Z'))

    expect(fields.modifiedLocally).toBe(false)
    expect(fields.lastStructureEditSource).toBe('REMOTE_IMPORT')
    expect(fields.structureHash).toBe(computeStructuredWorkoutHash(structure))
    expect(fields.remoteStructureHash).toBe(computeStructuredWorkoutHash(structure))
  })
})

describe('scaleStructureToDuration', () => {
  const on = (durationSeconds: number) => ({ type: 'Active', durationSeconds })
  const reps = (count: number, ...steps: object[]) => ({ steps: [{ reps: count, steps }] })

  it.each([
    ['two steps of an odd total', { steps: [on(300), on(300)] }, 541],
    ['many short repetitions', reps(40, on(30), on(30)), 2520],
    ['a third of the time', { steps: [on(600), on(300), on(700)] }, 533],
    ['a change of less than a minute', { steps: [on(600)] }, 630],
    ['repetitions with a warmup', { steps: [on(605), ...reps(7, on(45), on(15)).steps] }, 1234],
    ['one second for each step', { steps: [on(600), on(1), on(1)] }, 60]
  ])('adds up to the new duration with %s', (_name, structure, durationSec) => {
    const scaled = scaleStructureToDuration(structure, 9999, durationSec)
    expect(getStructuredWorkoutStepDurationSec(scaled)).toBe(durationSec)
  })

  it('leaves a rest that no whole second per repetition can cover', () => {
    const scaled = scaleStructureToDuration(reps(10, on(60)), 600, 905)
    expect(scaled).toEqual(reps(10, on(91)))
  })
})
