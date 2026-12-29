import { describe, expect, it } from 'vitest'

import {
  findOwnEntries,
  followCorrectedEntry,
  mergeRecord
} from '../../../../server/utils/merge-record'
import { findCorrectedLoad } from '../../../../server/utils/services/deduplicationService'

const entry = {
  id: 'entry',
  source: 'manual',
  title: 'Manual ride',
  tss: 70,
  trainingLoad: null,
  rpe: 7,
  durationSec: 3600,
  notes: null,
  manuallyEditedFields: [] as string[],
  isDuplicate: false
}
const device = {
  id: 'device',
  source: 'garmin',
  title: 'Cycling',
  tss: 55,
  trainingLoad: 58,
  rpe: null,
  durationSec: 3600,
  notes: null,
  manuallyEditedFields: [] as string[],
  isDuplicate: false
}

/** The device recording as it is stored after the entry was merged into it. */
function merged(receiver: any = device, donor: any = entry) {
  const load = findCorrectedLoad(receiver, [donor])
  const own = findOwnEntries(receiver, [donor], load?.manuallyEditedFields)
  const record = mergeRecord(receiver, { ...load }, { load: donor, entries: own.donors })
  return { ...receiver, ...load, ...own.data, ...record }
}

const hidden = { ...entry, isDuplicate: true, tss: 50, rpe: 5 }

describe('a correction of a merged entry', () => {
  it('reaches the activity that shows it, and a second one does as well', () => {
    const visible = merged()
    const data = followCorrectedEntry(visible, hidden, [hidden])!

    expect(data).toMatchObject({ tss: 50, rpe: 5, sessionRpe: 300 })
    expect(data).not.toHaveProperty('title')

    const next = { ...visible, ...data }
    expect(followCorrectedEntry(next, hidden, [hidden])).toBeNull()
    expect(followCorrectedEntry(next, { ...hidden, tss: 40 }, [])).toMatchObject({ tss: 40 })
  })

  it('leaves what was edited on the visible activity since', () => {
    const visible = { ...merged(), tss: 90, rpe: 9 }

    expect(followCorrectedEntry(visible, hidden, [hidden])).toBeNull()
  })

  it('gives the activity its own load back when the entry states none any more', () => {
    const data = followCorrectedEntry(merged(), { ...hidden, tss: null, rpe: 7 }, [])

    expect(data).toMatchObject({ tss: 55, trainingLoad: 58 })
    expect((data as any).manuallyEditedFields).not.toContain('tss')
  })

  it('leaves a load alone that a provider measured on the copy', () => {
    const load = { tss: 64, trainingLoad: 64 }
    const copy: any = { ...device, ...load, id: 'copy' }
    const receiver = { ...device, tss: null, trainingLoad: null }
    const visible: any = {
      ...receiver,
      ...load,
      ...mergeRecord(receiver, load, { measuredLoad: copy })
    }

    expect(followCorrectedEntry(visible, { ...copy, isDuplicate: true }, [])).toBeNull()
  })

  it('leaves an activity alone that got the values through another merge', () => {
    const first = merged()
    const visible = merged({ ...device, id: 'other', tss: 30 }, first)

    expect(followCorrectedEntry(visible, hidden, [{ ...first, isDuplicate: true }])).toBeNull()
  })
})
