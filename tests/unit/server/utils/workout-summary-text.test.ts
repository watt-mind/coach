import { describe, expect, it } from 'vitest'
import { buildWorkoutStreamInsights } from '../../../../server/utils/workout-email-stream-insights'
import { workoutSummaryText, type SummaryKey } from '../../../../server/utils/workout-summary-text'
import { UI_LOCALES } from '../../../../shared/ui-locale'
import english from '../../../../server/utils/email-locales/en.json'

const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort()

describe('workout summary text of the emails', () => {
  it.each(UI_LOCALES)('has every sentence with its values in %s', async (locale) => {
    const messages = (await import(`../../../../server/utils/email-locales/${locale}.json`)).default
      .WorkoutSummary
    for (const [key, source] of Object.entries(english.WorkoutSummary)) {
      expect(placeholders(messages[key] ?? ''), key).toEqual(placeholders(source))
      expect(workoutSummaryText(locale)(key as SummaryKey), key).toBeTruthy()
    }
  })

  it('writes the numbers as the language does', () => {
    expect(workoutSummaryText('de')('drift_ef', { pct: 4.3 })).toBe('EF-Abfall 4,3 %')
    expect(workoutSummaryText(null)('drift_ef', { pct: 4.3 })).toBe('efficiency loss 4.3%')
  })

  it('writes no minus in front of a zero', () => {
    const say = workoutSummaryText('en')
    expect(say.signed(-0)).toBe('+0')
    expect(say('drift_ef', { pct: -0 })).toBe('efficiency loss 0%')
  })

  it('writes the stream insights in the language of the athlete', () => {
    const points = 3678
    const series = (value: number) => Array.from({ length: points }, () => value)
    const seconds = Array.from({ length: points }, (_, i) => i)
    const result = buildWorkoutStreamInsights({
      language: 'de',
      durationSec: 3200,
      decouplingPct: 4.3,
      ftp: 250,
      streams: {
        time: seconds,
        watts: series(180),
        heartrate: series(130),
        cadence: series(90),
        distance: seconds
      }
    })

    const text = [...result.bullets, result.whatItMeans, result.nextWorkoutSuggestion].join(' ')
    expect(text).toContain('Herz-Drift')
    expect(text).toContain('Entkopplung 4,3 %')
    // The duration mismatch is still found when its sentence is not English
    expect(result.whatItMeans).toContain('Lücken')
    expect(text).not.toMatch(
      /Heart rate drift|Pacing: power|Intensity|What this means|For your next/
    )
  })
})
