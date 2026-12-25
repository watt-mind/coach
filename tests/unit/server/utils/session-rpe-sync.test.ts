import { describe, expect, it } from 'vitest'
import { keepManualEdits } from '../../../../server/utils/workout-edits'

// 60 minutes at RPE 5, corrected to 30 minutes
const stored = {
  durationSec: 1800,
  rpe: 5,
  sessionRpe: 150,
  manuallyEditedFields: ['durationSec', 'sessionRpe']
}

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

  it('keeps a load that was entered as it is', () => {
    expect(keepManualEdits({ rpe: 8, sessionRpe: 480 }, { ...stored, sessionRpe: 999 })).toEqual({
      rpe: 8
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
