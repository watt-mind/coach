import { UI_LOCALES } from '../../../../shared/ui-locale'
import { localizedEmailProps } from '../../../../server/utils/email-body-i18n'
import { describe, expect, it } from 'vitest'
import { config } from '@vue-email/compiler'
import { dailyEmailProps } from '../../../../server/utils/daily-recommendation-i18n'
import { resolveEmailSubject } from '../../../../server/utils/email-i18n'
import { Window } from 'happy-dom'
import { resolve } from 'path'

const emailDir = resolve(process.cwd(), 'app/emails')
const vueEmail = config(emailDir, { verbose: false })

async function render(templateFileName: string, props: Record<string, unknown>) {
  return vueEmail.render(templateFileName, { props })
}

function readableText(html: string) {
  const document = new new Window().DOMParser().parseFromString(html, 'text/html')
  return document.body.textContent.replace(/\s+/g, ' ')
}

describe('email templates', () => {
  it('Welcome snapshot + unsubscribe footer', async () => {
    const result = await render('Welcome.vue', {
      name: 'Alex Athlete',
      unsubscribeUrl: 'https://coachwatts.com/unsubscribe?token=test'
    })

    expect(result.html).toMatchSnapshot()
    expect(result.html).toContain('manage your email preferences')
    expect(result.html).toContain('https://coachwatts.com/unsubscribe?token=test')
    expect(result.html).toContain('Join Coach Watts on Discord')
    expect(result.html).toContain('discord.gg/dPYkzg49T9')
    expect(result.html).toContain('Connect Your First Data Source')
  })

  it('WorkoutAnalysisReady snapshot + unsubscribe footer', async () => {
    const result = await render('WorkoutAnalysisReady.vue', {
      name: 'Alex Athlete',
      workoutId: 'workout-1',
      workoutTitle: 'Threshold Intervals',
      overallScore: 8,
      analysisSummary: 'Solid pacing with one late fade.',
      recommendationHighlights: ['Start first interval 10W lower', 'Fuel earlier in warmup'],
      adherenceSummary: 'You stayed close to planned duration and intensity.',
      adherenceScore: 86,
      unsubscribeUrl: 'https://coachwatts.com/unsubscribe?token=test'
    })

    expect(result.html).toMatchSnapshot()
    expect(result.html).toContain('manage your email preferences')
  })

  it('WorkoutAnalysisReady shows an adherence score and a load of zero', async () => {
    const result = await render('WorkoutAnalysisReady.vue', {
      workoutId: 'workout-1',
      tss: 0,
      adherenceScore: 0
    })

    const text = readableText(result.html)
    expect(text).toContain('0/100')
    expect(text).toContain('TSS')
  })

  it.each([
    [40, 'Detected Peak 40-minute effort: 4:10/km'],
    [undefined, 'Detected Peak: 4:10/km']
  ])('ThresholdUpdateDetected names an effort of %s minutes', async (minutes, expected) => {
    const result = await render('ThresholdUpdateDetected.vue', {
      workoutTitle: 'Long Run',
      metricLabel: 'Threshold Pace',
      oldValue: '4:46',
      newValue: '4:10',
      unit: '/km',
      peakValue: '4:10',
      peakDurationMinutes: minutes
    })

    const text = readableText(result.html)
    expect(text).toContain(expected)
  })

  it('DailyRecommendation snapshot + unsubscribe footer', async () => {
    const result = await render('DailyRecommendation.vue', {
      name: 'Alex Athlete',
      date: 'Saturday, Feb 21',
      recommendation: 'PROCEED',
      reasoning: 'Great readiness and stable fatigue.',
      unsubscribeUrl: 'https://coachwatts.com/unsubscribe?token=test'
    })

    expect(result.html).toMatchSnapshot()
    expect(result.html).toContain('manage your email preferences')
  })

  it('SubscriptionStarted snapshot + unsubscribe footer', async () => {
    const result = await render('SubscriptionStarted.vue', {
      name: 'Alex Athlete',
      tier: 'PRO',
      unsubscribeUrl: 'https://coachwatts.com/unsubscribe?token=test'
    })

    expect(result.html).toMatchSnapshot()
    expect(result.html).toContain('manage your email preferences')
  })

  it('TrialEndingSoon snapshot + unsubscribe footer', async () => {
    const result = await render('TrialEndingSoon.vue', {
      name: 'Alex Athlete',
      trialEndsAt: 'Saturday, July 18',
      usageHighlights: [{ operation: 'daily checkin', count: 3 }],
      supporterHighlights: [{ label: 'Daily check-ins', value: '2/day' }],
      pricingUrl: 'https://coachwatts.com/settings/billing',
      unsubscribeUrl: 'https://coachwatts.com/unsubscribe?token=test'
    })

    expect(result.html).toContain('performance trial ends soon')
    expect(result.html).toContain('Manage email preferences')
    expect(result.html).toContain('https://coachwatts.com/settings/billing')
  })

  it('WorkoutReceived snapshot + unsubscribe footer', async () => {
    const result = await render('WorkoutReceived.vue', {
      name: 'Alex Athlete',
      workoutId: 'workout-1',
      workoutTitle: 'Progression Run',
      previewLine:
        'Progression Run is synced. Open for insights, load context, and sport-specific cues.',
      heroTitle: 'Workout synced and momentum building.',
      introLine: 'Solid work today. Progression Run is now on your timeline and ready to review.',
      workoutDate: 'Saturday, Feb 21',
      workoutType: 'Run',
      durationMinutes: 48,
      distanceValue: 10.2,
      distanceUnitLabel: 'km',
      elevationGain: 132,
      averageHr: 154,
      maxHr: 172,
      averageCadence: 168,
      averageWatts: 245,
      normalizedPower: 258,
      tss: 62,
      tss7d: 238,
      weeklyTssBaseline28d: 212,
      loadContextLabel: 'Progressive Week',
      loadContextBody:
        'You are training above your recent baseline in a productive range that supports progression.',
      loadDeltaPct: 12,
      sportLensLabel: 'Run Lens',
      sportLensBody:
        'Average HR was about 91% of LTHR, a steady effort that builds durable race fitness.',
      kilojoules: 690,
      calories: 740,
      workoutsLast7Days: 3,
      consistencyMessage: 'That is 3 sessions in the last 7 days. Strong consistency momentum.',
      quickTakeLabel: 'Productive',
      quickTakeBody:
        'This load is in a productive range and supports fitness gains without excessive strain.',
      efficiencyMessage:
        'Efficiency signal: you produced strong power while keeping heart rate controlled.',
      ctaLabel: 'View Full Analysis & Splits',
      nextStepMessage: 'See how this session impacted your Fitness vs Fatigue trend.',
      workoutUrl: 'https://coachwatts.com/workouts/workout-1',
      unsubscribeUrl: 'https://coachwatts.com/unsubscribe?token=test'
    })

    expect(result.html).toMatchSnapshot()
    expect(result.html).toContain('manage your email preferences')
  })

  it('keeps the workout id of the chat link apart from the tracking parameters', async () => {
    const result = await render('WorkoutReceived.vue', {
      name: 'Alex Athlete',
      workoutId: 'workout-1',
      workoutTitle: 'Progression Run',
      shareUrl: 'https://coachwatts.com/workouts/workout-1?share=true',
      chatUrl: 'https://coachwatts.com/chat?workoutId=workout-1',
      utmQuery: '?utm_source=coachwatts_email'
    })

    const href = result.html.match(/https:[^"\s]*\/chat\?[^"\s]*/)![0].replaceAll('&amp;', '&')
    expect(new URL(href).searchParams.get('workoutId')).toBe('workout-1')
  })
})

it.each([
  ['en', 'REST'],
  ['de', 'Ruhetag'],
  ['es', 'Descansar'],
  ['fr', 'Repos'],
  ['hu', 'Pihenés'],
  ['it', 'Riposo'],
  ['ja', '休養'],
  ['nl', 'Rust'],
  ['ru', 'Отдых'],
  ['zh', '休息']
])('renders a daily recommendation in %s', async (lang, label) => {
  const props = dailyEmailProps(lang!, {
    localDay: '2026-03-08',
    name: 'Alex',
    recommendation: 'REST'
  })
  const { html } = await render('DailyRecommendation.vue', { ...props, reasoning: '…' })
  expect(html).toContain(`lang="${lang}"`)
  expect(html).toContain(label)
  expect(html).toContain(String(props.date))
  expect(html).toContain('Alex')
  expect(html).not.toContain('{time}')
  if (lang !== 'en') {
    expect(html).not.toContain('Your plan for today')
    expect(html).not.toContain('manage your email preferences')
    expect(resolveEmailSubject('DailyRecommendation', lang)).not.toBe("Today's Training")
  }
})

it.each(['REST', 'ACTIVE_RECOVERY', 'REDUCE INTENSITY', 'MODIFY', 'OPTIONAL SESSION', 'PROCEED'])(
  'only suggests a shorter workout for a go-ahead (%s)',
  async (recommendation) => {
    const props = dailyEmailProps('en', { recommendation })
    const { html, text } = await render('DailyRecommendation.vue', {
      ...props,
      reasoning: 'Advice'
    })
    for (const body of [html, text])
      expect(body.includes('20–30')).toBe(recommendation === 'PROCEED')
  }
)

const samples = {
  WorkoutAnalysisReady: 'Your workout review is ready',
  Welcome: 'Ready to train smarter',
  TrialEndingSoon: 'Your performance trial ends soon',
  OnboardingDripDay2: 'Connect Your Training Platforms',
  OnboardingDripDay7: 'Your First Week Review',
  PaymentFailed: 'Action Required: Payment Failed',
  PaymentSucceeded: 'Payment Received',
  SubscriptionStarted: 'Your upgraded plan is live',
  SubscriptionCanceled: 'Subscription Canceled'
}
describe.each(UI_LOCALES)('email bodies in %s', (lang) => {
  it.each(Object.entries(samples))(
    'renders %s with localized actions and plain text',
    async (template, english) => {
      const props = {
        name: 'Alex',
        workoutTitle: 'Tempo',
        workoutType: 'Ride',
        workoutDate: 'Friday, Dec 25',
        workoutAt: '2026-12-25T23:10:00Z',
        trialEndsAt: 'Friday, December 25',
        trialEndInstant: '2026-12-25T23:10:00Z',
        tier: 'PRO',
        amount: '7.50 EUR',
        usageHighlights: [{ operation: 'daily checkin', count: 2 }],
        supporterHighlights: [{ label: 'Daily check-ins', value: '2/day' }]
      }
      const base = { ...props, lang }
      const result = lang === 'en' ? await render(template + '.vue', base) : null
      const localized = localizedEmailProps(template, lang, props, 'Europe/Berlin')
      const { html, text } = await render(template + '.vue', { ...base, ...localized })
      expect(html).toContain(`lang="${lang}"`)
      expect(text).toContain('Alex')
      if (lang === 'en') {
        expect(html).toBe(result!.html)
        expect(text.toLowerCase()).toContain(english.toLowerCase())
        return
      }
      expect(resolveEmailSubject(template, lang, undefined, props)).not.toBe(
        resolveEmailSubject(template, 'en', undefined, props)
      )
      for (const part of [html, text]) {
        expect(part.toLowerCase()).not.toContain(english.toLowerCase())
        expect(part).not.toMatch(
          /Hi Alex|at any time|Unsubscribe|View plans|Open Coach Watts|Update Payment|Reactivate Subscription|View Billing|Review My|Connect Your First|View Dashboard|Connect Integrations|Daily check-ins|daily checkin|2\/day|\{\w+\}/
        )
      }
      if (['WorkoutAnalysisReady', 'TrialEndingSoon'].includes(template)) {
        expect(text).toContain('26')
        expect(text).not.toContain('Friday')
      }
      if (template.startsWith('Payment')) expect(text).toContain('EUR')
    }
  )
})

it.each([
  ['en', 'has ended', 'now on the Free plan', 'training data is still there'],
  ['de', 'ist beendet', 'jetzt im Free-Tarif', 'Trainingsdaten bleiben erhalten'],
  ['es', 'ha finalizado', 'ahora está en el plan Free', 'Conservas tus datos de entrenamiento'],
  ['fr', 'a pris fin', 'désormais au forfait Free', 'données d’entraînement sont conservées'],
  ['hu', 'véget ért', 'most a Free csomaghoz tartozik', 'edzésadataid megmaradnak'],
  ['it', 'è terminato', 'ora è sul piano Free', 'dati di allenamento sono conservati'],
  ['ja', '終了しました', '現在、Free プラン', 'トレーニングデータはそのまま残ります'],
  ['nl', 'is afgelopen', 'nu het Free-abonnement', 'trainingsgegevens blijven bewaard'],
  ['ru', 'завершилась', 'сейчас на тарифе Free', 'данные о тренировках сохранены'],
  ['zh', '已结束', '目前使用 Free 方案', '训练数据已保留']
])('describes the completed downgrade in %s', async (lang, ...phrases) => {
  const props = { tier: 'PRO' }
  const { html, text } = await render('SubscriptionCanceled.vue', {
    ...props,
    ...localizedEmailProps('SubscriptionCanceled', lang, props, 'UTC')
  })
  for (const body of [html, text]) {
    const normalized = body.replace(/\s+/g, ' ').toLowerCase()
    for (const phrase of ['PRO', ...phrases]) expect(normalized).toContain(phrase.toLowerCase())
  }
})

it('writes the workout received email in the language of the athlete', async () => {
  const props = {
    name: 'Anna',
    workoutId: 'workout-1',
    workoutTitle: 'Tempo',
    heroTitle: 'Workout synced and momentum building.',
    ctaLabel: 'Open Workout Details',
    distanceValue: 10.5,
    distanceUnitLabel: 'km',
    tss: 62.4,
    shareUrl: 'https://coachwatts.com/workouts/workout-1?share=true'
  }
  const localized = localizedEmailProps('WorkoutReceived', 'de', props, 'Europe/Berlin')
  const { html, text } = await render('WorkoutReceived.vue', { ...props, ...localized })

  expect(html).toContain('lang="de"')
  expect(text).toContain('Hallo Anna,')
  expect(text).toContain('10,5')
  expect(text).toContain('62,4')
  for (const english of ['Hi Anna', 'Volume', 'Open Workout Details', 'momentum', 'You can'])
    expect(text).not.toContain(english)
  expect(resolveEmailSubject('WorkoutReceived', 'de', undefined, { ...props, ...localized })).toBe(
    'Training erfasst – Anna, 10,5 km'
  )
})
