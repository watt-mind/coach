import { describe, expect, it } from 'vitest'
import { keepManualEdits } from '../../../../server/utils/workout-edits'

// 60 minutes at RPE 5, corrected to 30 minutes
const stored = {
  durationSec: 1800,
  rpe: 5,
  sessionRpe: 150,
  manuallyEditedFields: ['durationSec', 'sessionRpe']
}

it('does not bring back the speed over a distance the athlete corrected', () => {
  const update = { distanceMeters: 5000, averageSpeed: 3.333 }
  expect(keepManualEdits(update, { manuallyEditedFields: ['distanceMeters'] })).toEqual({})
  expect(keepManualEdits(update, { manuallyEditedFields: ['title'] })).toEqual(update)
})

it.each([
  // 10 km in an hour, corrected to 12 km. The provider corrects the time to 50 minutes.
  [['distanceMeters'], { durationSec: 3000, distanceMeters: 10000, averageSpeed: 3.3 }, 4],
  [['durationSec'], { durationSec: 3000, distanceMeters: 18000, averageSpeed: 6 }, 5],
  [['distanceMeters', 'durationSec'], { durationSec: 1, distanceMeters: 1 }, undefined],
  [['distanceMeters'], { averageSpeed: 9 }, undefined]
])('keeps the speed in step when a sync changes what %o left', (fields, update, speed) => {
  const corrected = { distanceMeters: 12000, durationSec: 3600, averageSpeed: 12000 / 3600 }
  const kept = keepManualEdits(update, { ...corrected, manuallyEditedFields: fields })
  expect((kept as any).averageSpeed).toBe(speed)
})

describe('session-RPE load after a sync', () => {
  it('follows a new effort over a corrected duration', () => {
    expect(keepManualEdits({ durationSec: 3600, rpe: 8, sessionRpe: 480 }, stored)).toEqual({
      rpe: 8,
      sessionRpe: 240
    })
  })

  it('follows a new duration under an effort the athlete entered', () => {
    const rated = { ...stored, manuallyEditedFields: ['rpe', 'sessionRpe'] }
    expect(keepManualEdits({ durationSec: 3600, rpe: 2 }, rated)).toEqual({
      durationSec: 3600,
      sessionRpe: 300
    })
  })

  it('replaces a stored load that no longer fits effort and duration', () => {
    expect(keepManualEdits({ rpe: 8, sessionRpe: 480 }, { ...stored, sessionRpe: 999 })).toEqual({
      rpe: 8,
      sessionRpe: 240
    })
  })

  it('follows a new effort when only the load was derived here', () => {
    const confirmed = { ...stored, manuallyEditedFields: ['sessionRpe'] }
    expect(keepManualEdits({ rpe: 7 }, confirmed)).toEqual({ rpe: 7, sessionRpe: 210 })
  })

  it('does not derive a load from an effort that the update clears', () => {
    expect(keepManualEdits({ rpe: null, sessionRpe: null }, stored)).toEqual({
      rpe: null,
      sessionRpe: null
    })
  })

  it("leaves the provider's load alone without a correction", () => {
    const untouched = { ...stored, manuallyEditedFields: ['title'] }
    expect(keepManualEdits({ rpe: 8, sessionRpe: 470 }, untouched)).toEqual({
      rpe: 8,
      sessionRpe: 470
    })
  })
})
