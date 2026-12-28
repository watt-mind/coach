import { describe, expect, it } from 'vitest'
import { athleteEditedFields } from '../../../../server/utils/wellness-edits'
import { withoutImportedWellness } from '../../../../server/utils/wellness-wipe'

const row = (values: Record<string, unknown>) =>
  ({ id: 'w1', rawJson: null, history: null, lastSource: null, ...values }) as any
const imported = { source: 'garmin', changes: 'created' }
const edit = (field: string, value: unknown) => ({
  source: 'manual_edit',
  changedFields: [field],
  changes: { [field]: { old: null, new: value } }
})

describe('withoutImportedWellness', () => {
  it('keeps the entered fields of an imported day and drops the rest', () => {
    const history = [imported, edit('injury', 'Knee'), { source: 'garmin', changes: { hrv: {} } }]
    const result = withoutImportedWellness(
      row({ hrv: 55, tsb: 3, injury: 'Knee', rawJson: { hrv: 55 }, history, lastSource: 'garmin' })
    ) as any

    expect(result).toMatchObject({
      hrv: null,
      tsb: null,
      injury: 'Knee',
      customMetrics: {},
      history: [history[1]],
      lastSource: 'manual_edit',
      aiAnalysisStatus: 'NOT_STARTED'
    })
    // The next sync fills the day again, except for what the athlete entered
    expect([...athleteEditedFields(result.history, result)]).toEqual(['injury'])
  })

  it('keeps both durations of a corrected night', () => {
    const history = [imported, edit('sleepHours', 7)]
    expect(
      withoutImportedWellness(
        row({ sleepHours: 7, sleepSecs: 25200, sleepScore: 90, rawJson: {}, history })
      )
    ).toMatchObject({ sleepHours: 7, sleepSecs: 25200, sleepScore: null })
  })

  it('leaves a day the athlete entered alone, with its analysis', () => {
    const history = [{ source: 'manual', changes: 'created', changedFields: ['mood'] }]
    expect(withoutImportedWellness(row({ mood: 7, history }))).toBe('keep')
  })

  it('tells days without a history apart by the raw data of the provider', () => {
    expect(withoutImportedWellness(row({ comments: 'Tired' }))).toBe('keep')
    expect(withoutImportedWellness(row({ hrv: 55, rawJson: { hrv: 55 } }))).toBe('delete')
  })

  it('deletes a day whose only edit cleared a value', () => {
    const history = [imported, edit('weight', null)]
    expect(withoutImportedWellness(row({ hrv: 55, weight: null, rawJson: {}, history }))).toBe(
      'delete'
    )
  })

  it('keeps a weight that was corrected in Measurements', () => {
    const result = withoutImportedWellness(
      row({ hrv: 55, weight: 82, rawJson: {}, history: [imported] }),
      { weight: 72 }
    ) as any

    expect(result).toMatchObject({ weight: 72, hrv: null })
    expect(athleteEditedFields(result.history).has('weight')).toBe(true)
  })

  it('returns to the entered value that an old import replaced', () => {
    const history = [
      imported,
      edit('weight', 72),
      { source: 'garmin', changes: { weight: { old: 72, new: 82 } } }
    ]
    expect(withoutImportedWellness(row({ weight: 82, rawJson: {}, history }))).toMatchObject({
      weight: 72
    })
  })

  it('leaves no imported value in the history of a corrected day', () => {
    const change = (old: number, value: number) => ({
      source: 'manual_edit',
      changedFields: ['hrv'],
      changes: { hrv: { old, new: value } }
    })
    const history = [imported, change(41, 50), change(50, 51)]
    const result = withoutImportedWellness(row({ hrv: 51, rawJson: {}, history }), {
      weight: 72
    }) as any

    expect(result.history.map((entry: any) => entry.changes)).toEqual([
      { hrv: { old: null, new: 50 } },
      { hrv: { old: 50, new: 51 } },
      { weight: { old: null, new: 72 } }
    ])
  })

  it('wipes a day without raw data when a provider wrote it last', () => {
    expect(withoutImportedWellness(row({ hrv: 55, lastSource: 'garmin' }))).toBe('delete')
  })
})
