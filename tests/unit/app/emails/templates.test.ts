import { describe, expect, it } from 'vitest'
import { config } from '@vue-email/compiler'
import { dailyEmailProps } from '../../../../server/utils/daily-recommendation-i18n'
import { resolveEmailSubject } from '../../../../server/utils/email-i18n'
import { resolve } from 'path'

const emailDir = resolve(process.cwd(), 'app/emails')
const vueEmail = config(emailDir, { verbose: false })

async function render(templateFileName: string, props: Record<string, unknown>) {
  return vueEmail.render(templateFileName, { props })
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
