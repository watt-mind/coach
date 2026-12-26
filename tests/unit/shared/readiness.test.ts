import { describe, expect, it } from 'vitest'
import { formatReadiness, readinessPercent } from '../../../shared/readiness'
import { buildMetricsSummary } from '../../../server/utils/gemini'

describe('readiness wording', () => {
  it('reads a value over 10 as a percentage and a smaller one as out of 10', () => {
    expect(formatReadiness(85)).toBe('85%')
    expect(formatReadiness(9)).toBe('9/10')
    expect(readinessPercent(9)).toBe(90)
  })

  it('reads a small HRV4Training value as a percentage, unless a device wrote it', () => {
    const readinessScale = 'HRV4TRAINING'
    expect(formatReadiness(8, { readinessScale, lastSource: 'intervals' })).toBe('8%')
    expect(formatReadiness(8, { readinessScale, lastSource: 'oura' })).toBe('8/10')
  })

  it.each([
    ['an edit', [{ source: 'manual_edit', changes: { readiness: { old: 7, new: 8 } } }], '8%'],
    [
      'an edit before a device added sleep',
      [
        { source: 'manual_edit', changes: { readiness: { old: null, new: 8 } } },
        { source: 'garmin', changes: { sleepSecs: { old: null, new: 100 } } }
      ],
      '8%'
    ],
    [
      'a day the athlete created',
      [{ source: 'manual', changes: 'created', changedFields: ['readiness'] }],
      '8%'
    ],
    ['an app', [{ source: 'oauth:app', changes: 'created' }], '8%'],
    [
      'a device, before an edit of the weight',
      [
        { source: 'garmin', changes: 'created' },
        { source: 'manual_edit', changes: { weight: { old: null, new: 70 } } }
      ],
      '8/10'
    ],
    [
      'a device on a day the athlete created',
      [
        { source: 'manual', changes: 'created', changedFields: ['weight'] },
        { source: 'garmin', changes: { readiness: { old: null, new: 8 } } }
      ],
      '8/10'
    ]
  ])('reads the scale of %s from the history', (_name, history, expected) => {
    const lastSource = history.at(-1)!.source
    expect(formatReadiness(8, { history, lastSource })).toBe(expected)
  })

  it('knows a device score from the history whoever wrote last, also with HRV4Training', () => {
    const history = [
      { source: 'garmin', changes: 'created' },
      { source: 'intervals', changes: { ctl: { old: 1, new: 2 } } }
    ]
    const origin = { history, lastSource: 'intervals', readinessScale: 'HRV4TRAINING' }
    expect(readinessPercent(7, origin)).toBe(70)
  })

  it('takes the scale the server decided', () => {
    expect(readinessPercent(7, { readinessOutOf: 100 })).toBe(7)
    expect(readinessPercent(7, { readinessOutOf: 10 })).toBe(70)
  })

  it('does not write 85/10 into the report summary', () => {
    const unmeasured =
      'fatigue hrv hrvSdnn hydration injury mood motivation recoveryScore ' +
      'respiration restingHr sleepHours sleepScore soreness spO2 stress'
    const summary = buildMetricsSummary([
      {
        ...Object.fromEntries(unmeasured.split(' ').map((field) => [field, null])),
        date: new Date('2026-03-08T00:00:00Z'),
        readiness: 85
      }
    ])
    expect(summary).toContain('Readiness 85%')
  })
})
