import { describe, expect, it } from 'vitest'
import { findOwnEntries } from '../../../../server/utils/merge-record'
import { findCorrectedLoad } from '../../../../server/utils/services/deduplicationService'

const recording = {
  id: 'recording',
  source: 'garmin',
  title: 'Morning Ride',
  rpe: null,
  tss: 60,
  durationSec: 3600,
  manuallyEditedFields: [] as string[]
}
const logged = {
  id: 'logged',
  source: 'manual',
  title: 'Hill repeats',
  description: 'Five climbs',
  rpe: 8,
  tss: 90,
  durationSec: 3600,
  manuallyEditedFields: [] as string[]
}

describe('a logged workout without edit marks', () => {
  it('keeps its title, description and rating on the recording that takes its place', () => {
    const { data } = findOwnEntries(recording, [logged])

    expect(data).toMatchObject({
      title: 'Hill repeats',
      description: 'Five climbs',
      rpe: 8,
      sessionRpe: 480
    })
    expect(data.manuallyEditedFields).toEqual(['title', 'description', 'rpe'])
  })

  it('keeps them when it takes the place of an edited recording', () => {
    const edited = { ...recording, title: 'Renamed', manuallyEditedFields: ['title'] }

    expect(findOwnEntries(logged, [edited]).data).toEqual({})
  })

  it('takes the edits of the recording that hid it before merges were recorded', () => {
    const edited = { ...recording, title: 'Renamed', manuallyEditedFields: ['title'] }
    const hidden = { ...logged, isDuplicate: true }

    expect(findOwnEntries(hidden, [edited]).data).toMatchObject({ title: 'Renamed' })
    const corrected = { ...hidden, manuallyEditedFields: ['title'] }
    expect(findOwnEntries(corrected, [edited]).data).toEqual({})
  })

  it('gives way to an edit of another copy', () => {
    const edited = { ...recording, id: 'other', rpe: 5, manuallyEditedFields: ['rpe'] }

    expect(findOwnEntries(recording, [logged, edited]).data.rpe).toBe(5)
  })

  it('keeps the load that was entered, but not one that we estimated', () => {
    expect(findCorrectedLoad(recording, [logged])).toMatchObject({ tss: 90 })
    expect(findCorrectedLoad(recording, [{ ...logged, tssEstimate: 90 }])).toBeNull()
  })

  it('leaves a measured load alone when an old logged one can be our estimate', () => {
    const old = { ...logged, tssEstimate: null, createdAt: new Date('2026-11-02T08:00:00Z') }

    expect(findCorrectedLoad(recording, [old])).toBeNull()
    const marked = { ...old, manuallyEditedFields: ['tss'] }
    expect(findCorrectedLoad(recording, [marked])).toMatchObject({ tss: 90 })
    const since = { ...old, createdAt: new Date('2026-12-28T08:00:00Z') }
    expect(findCorrectedLoad(recording, [since])).toMatchObject({ tss: 90 })
  })

  it('does not pass on a load as entered that an earlier merge took from a recording', () => {
    const filled = { ...logged, tss: 60 }
    const better = { ...recording, id: 'better', tss: 64 }

    expect(findCorrectedLoad(recording, [filled])).toBeNull()
    expect(findCorrectedLoad(better, [filled, { ...recording, isDuplicate: true }])).toBeNull()
    const marked = { ...filled, manuallyEditedFields: ['tss'] }
    expect(findCorrectedLoad(recording, [marked])).toMatchObject({ tss: 60 })
  })
})
