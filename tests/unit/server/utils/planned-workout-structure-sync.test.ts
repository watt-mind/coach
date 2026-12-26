import { describe, expect, it } from 'vitest'
import {
  buildRemoteStructureCreateFields,
  buildStructureEditFields,
  buildStructurePublishFields,
  computeStructuredWorkoutHash,
  shouldAcceptRemoteStructure,
  getStructuredWorkoutStepDurationSec,
  moveMessagesWithSteps,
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

    const decision = shouldAcceptRemoteStructure(local, remote)

    expect(decision.accept).toBe(false)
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

    const decision = shouldAcceptRemoteStructure(local, remote)

    expect(decision.accept).toBe(true)
    expect(decision.reason).toBe('local_missing_structure')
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

    const decision = shouldAcceptRemoteStructure(local, remote)

    expect(decision.accept).toBe(true)
    expect(decision.reason).toBe('local_structure_duration_mismatch')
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

    const decision = shouldAcceptRemoteStructure(local, remote)

    expect(decision.accept).toBe(false)
    expect(decision.reason).toBe('local_modified')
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

    const decision = shouldAcceptRemoteStructure(local, remote)

    expect(decision.accept).toBe(true)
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

describe('rests at the wall', () => {
  const swim = {
    steps: [{ type: 'Active', distance: 100, durationSeconds: 100, reps: 6, restSeconds: 20 }]
  }
  const remote = {
    steps: [
      {
        reps: 6,
        steps: [
          { type: 'Active', distance: 100, durationSeconds: 100 },
          { type: 'Rest', durationSeconds: 20 }
        ]
      }
    ]
  }

  it.each([720, 600])('keep an edited swim of %i s from being replaced', (durationSec) => {
    const local = {
      structuredWorkout: swim,
      durationSec,
      modifiedLocally: true,
      lastStructureEditSource: 'AI'
    }
    const event =
      durationSec === 720 ? remote : { steps: [{ type: 'Active', durationSeconds: 600 }] }
    expect(shouldAcceptRemoteStructure(local, event)).toMatchObject({ accept: false })
  })

  it('count when the session gets another duration', () => {
    expect(scaleStructureToDuration(swim, 720, 720)).toBeNull()
    expect(scaleStructureToDuration(swim, 720, 1440)).toMatchObject({
      steps: [{ durationSeconds: 200, restSeconds: 40 }]
    })
  })
})

it('hashes a structure as before the planned length was noted', () => {
  const step = { type: 'Active', distance: 400, durationSeconds: 96 }
  expect(computeStructuredWorkoutHash({ steps: [{ ...step, prescribedBy: 'distance' }] })).toBe(
    computeStructuredWorkoutHash({ steps: [step] })
  )
})

describe('timed messages of a session whose steps change', () => {
  const session = (first: number, main: number) => ({
    steps: [
      { type: 'Warmup', durationSeconds: first },
      { type: 'Active', reps: 2, steps: [{ type: 'Active', durationSeconds: main }] }
    ]
  })
  const messages = [
    { timestamp: 300, text: 'Easy' },
    { timestamp: 2700, text: 'Push' },
    { timestamp: 3600, text: 'Done' }
  ]
  const times = (structure: any) => structure.messages.map((message: any) => message.timestamp)

  it('move with a session that is made shorter', () => {
    const scaled = scaleStructureToDuration({ ...session(1200, 1200), messages }, 3600, 1800)
    expect(times(scaled)).toEqual([150, 1350, 1800])
  })

  it('stay in their step when only an earlier one changes', () => {
    const moved = moveMessagesWithSteps(session(1200, 1200), { ...session(600, 1200), messages })
    expect(times(moved)).toEqual([150, 2100, 3000])
  })

  it('stay where they are when steps are added', () => {
    const { steps } = session(1200, 1200)
    const next = { steps: [...steps, { durationSeconds: 60 }], messages }
    expect(moveMessagesWithSteps(session(1200, 1200), next)).toBe(next)
  })
})
