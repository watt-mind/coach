import { describe, it, expect } from 'vitest'
import { resolveEmailSubject } from '../../../../server/utils/email-i18n'

describe('Email i18n Subject Resolution', () => {
  it('keeps the admin broadcast subject verbatim', () => {
    expect(resolveEmailSubject('MarketingBroadcast', 'fr', 'May updates')).toBe('May updates')
  })
  it.each(['en', 'fr', 'de', 'hu', 'es', 'ja', 'nl', 'ru', 'it', 'zh'])(
    'uses the supplied tier and data in %s',
    (lang) => {
      for (const [key, props, value] of [
        ['SubscriptionStarted', { tier: 'SUPPORTER' }, 'Supporter'],
        ['SubscriptionStarted', { tier: 'PRO' }, 'Pro'],
        ['CoachInvite', { coachName: 'Sam' }, 'Sam'],
        ['TeamInvite', { teamName: 'Alpine' }, 'Alpine'],
        ['WorkoutReceived', { workoutTitle: 'Tempo' }, 'Tempo'],
        [
          'WorkoutReceived',
          { name: 'Sam Reed', distanceValue: 32, distanceUnitLabel: 'km' },
          '32 km'
        ],
        ['WorkoutAnalysisReady', { workoutTitle: 'Intervals' }, 'Intervals'],
        ['ThresholdUpdateDetected', { sportProfileName: 'Ride', metricLabel: 'FTP' }, 'Ride FTP'],
        ['DailyRecommendation', { recommendation: 'Rest' }, 'Rest']
      ] as const) {
        const subject = resolveEmailSubject(key, lang, 'English fallback', props)
        expect.soft(subject).toContain(value)
        if (lang !== 'en')
          expect.soft(subject).not.toBe(resolveEmailSubject(key, 'en', undefined, props))
      }
    }
  )
  it('resolves English subject by default', () => {
    const subject = resolveEmailSubject('Welcome', 'en')
    expect(subject).toBe('Welcome to Coach Watts!')
  })

  it('resolves Hungarian subject when uiLanguage is hu', () => {
    const subject = resolveEmailSubject('Welcome', 'hu')
    expect(subject).toBe('Üdvözlünk a Coach Watts platformon!')
  })

  it('resolves German subject for DailyRecommendation', () => {
    const subject = resolveEmailSubject('DailyRecommendation', 'de')
    expect(subject).toBe('Heutiges Training')
  })

  it('resolves Spanish subject for ThresholdUpdateDetected', () => {
    const subject = resolveEmailSubject('ThresholdUpdateDetected', 'es')
    expect(subject).toBe('¡Nivel arriba! Nuevo umbral detectado')
  })

  it('falls back to English when language is unsupported', () => {
    const subject = resolveEmailSubject('Welcome', 'sw')
    expect(subject).toBe('Welcome to Coach Watts!')
  })

  it('uses fallback subject when templateKey is unknown', () => {
    const subject = resolveEmailSubject('CustomUnknownKey', 'hu', 'Custom Subject')
    expect(subject).toBe('Custom Subject')
  })
})
