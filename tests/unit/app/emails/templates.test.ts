import { UI_LOCALES } from '../../../../shared/ui-locale'
import { localizedEmailProps } from '../../../../server/utils/email-body-i18n'
import { describe, expect, it } from 'vitest'
import { config } from '@vue-email/compiler'
import { dailyEmailProps } from '../../../../server/utils/daily-recommendation-i18n'
import { resolveEmailSubject } from '../../../../server/utils/email-i18n'
import { getEmailTemplateDefinition } from '../../../../server/utils/email-template-registry'
import { buildWorkoutEmailReport } from '../../../../server/utils/workout-email-report'
import { workoutEmailExamples } from '../../fixtures/workout-email-examples'
import { Window } from 'happy-dom'
import { readdirSync, readFileSync } from 'fs'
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

const siteUrl = 'https://coachwatts.com'
const unsubscribeUrl = `${siteUrl}/unsubscribe?token=test`

/** Every email with the data its sender passes. */
const emails: Record<string, Record<string, unknown>> = {
  Welcome: {},
  OnboardingDripDay2: {},
  OnboardingDripDay7: {},
  ProductNews: {},
  WorkoutReceived: {
    workoutId: 'workout-1',
    workoutTitle: 'Tempo',
    workoutType: 'Ride',
    workoutAt: '2026-12-25T23:10:00Z',
    chatUrl: `${siteUrl}/chat?workoutId=workout-1`
  },
  WorkoutAnalysisReady: {
    workoutId: 'workout-1',
    workoutTitle: 'Tempo',
    workoutType: 'Ride',
    workoutAt: '2026-12-25T23:10:00Z'
  },
  ThresholdUpdateDetected: {
    workoutTitle: 'Tempo',
    metricLabel: 'Functional Threshold Power',
    oldValue: 245,
    newValue: 256,
    unit: 'W',
    peakValue: 270,
    percentIncrease: 4
  },
  SubscriptionStarted: { tier: 'PRO' },
  SubscriptionCanceled: { tier: 'PRO' },
  PaymentFailed: { tier: 'PRO', amount: '7.50 EUR' },
  PaymentSucceeded: { tier: 'PRO', amount: '7.50 EUR' },
  TrialEndingSoon: {
    trialEndsAt: 'Friday, December 25',
    trialEndInstant: '2026-12-25T23:10:00Z',
    usageHighlights: [{ operation: 'daily checkin', count: 2 }],
    supporterHighlights: [{ label: 'Daily check-ins', value: '2/day' }],
    pricingUrl: `${siteUrl}/settings/billing`
  },
  AccountDeletionScheduled: {
    initiatedBy: 'admin',
    actorEmail: 'staff@coachwatts.com',
    requestedAt: '2026-12-25T23:10:00Z'
  },
  CoachInvite: { coachName: 'Maria', joinUrl: `${siteUrl}/join/abc`, code: 'abc' },
  TeamInvite: { teamName: 'Alpine', role: 'COACH', joinUrl: `${siteUrl}/join/abc`, code: 'abc' },
  DailyRecommendation: { localDay: '2026-03-08', recommendation: 'PROCEED', reasoning: '…' },
  MarketingBroadcast: { headline: 'News', bodyContent: '…' }
}
const aboutWorkout = ['WorkoutReceived', 'WorkoutAnalysisReady']
const inviting = ['CoachInvite', 'TeamInvite']

const workoutReport = (example: string, language: string) => {
  const { input } = workoutEmailExamples[example]!()
  const next = input.next && { ...input.next, title: 'VO2max' }
  return buildWorkoutEmailReport({ ...input, next, language })
}

/** Renders an email as it is sent to somebody who uses the app in this language. */
async function renderEmail(template: string, lang = 'en', overrides: Record<string, unknown> = {}) {
  const props = {
    ...(!inviting.includes(template) && { name: 'Alex' }),
    ...emails[template],
    ...(aboutWorkout.includes(template) && { report: workoutReport('too-hard', lang) }),
    ...overrides
  }
  const localized =
    template === 'DailyRecommendation'
      ? dailyEmailProps(lang, props)
      : localizedEmailProps(template, lang, props, 'Europe/Berlin')
  return render(`${template}.vue`, {
    siteUrl,
    unsubscribeUrl,
    utmQuery: '?utm_source=coachwatts_email',
    ...props,
    ...localized
  })
}

const links = (html: string) =>
  [...html.matchAll(/href="([^"]*)"/g)].map(([, href]) => href!.replaceAll('&amp;', '&'))

describe('email templates', () => {
  it('has a sample of every template', () => {
    const templates = readdirSync(emailDir).filter((file) => file.endsWith('.vue'))
    expect(templates.sort()).toEqual(
      Object.keys(emails)
        .map((name) => `${name}.vue`)
        .sort()
    )
  })

  it.each(Object.keys(emails))(
    'links %s to the settings, and to unsubscribing only if it is optional',
    async (template) => {
      const hrefs = links((await renderEmail(template)).html)
      const optional = getEmailTemplateDefinition(template)!.audience !== 'TRANSACTIONAL'
      const account = !inviting.includes(template) && template !== 'AccountDeletionScheduled'

      expect(hrefs.includes(unsubscribeUrl)).toBe(optional)
      expect(hrefs.includes(`${siteUrl}/profile/settings?tab=communication`)).toBe(account)
      for (const href of hrefs) expect(() => new URL(href), href).not.toThrow()
    }
  )

  it.each(Object.keys(emails))('names the button of %s in its links', async (template) => {
    if (['AccountDeletionScheduled', 'MarketingBroadcast'].includes(template)) return
    const { html } = await renderEmail(template)
    const button = links(html).find((href) => href.includes('utm_content='))!
    expect(new URL(button).searchParams.get('utm_source')).toBe('coachwatts_email')

    const untracked = links((await renderEmail(template, 'en', { utmQuery: '' })).html)
    expect(untracked.join()).not.toContain('utm_')
  })

  it('uses only colors of the app', () => {
    const tokens = readFileSync(resolve(process.cwd(), 'shared/colors/tokens.json'), 'utf8')
    const files = readdirSync(emailDir, { recursive: true, encoding: 'utf8' })
    for (const file of files.filter((name) => name.endsWith('.vue'))) {
      const colors = readFileSync(resolve(emailDir, file), 'utf8').match(/#[0-9a-f]{3,8}\b/gi) ?? []
      for (const color of colors) expect(tokens.toLowerCase(), `${file}: ${color}`).toContain(color)
    }
  })

  it.each(Object.keys(workoutEmailExamples))('shows all of the report on %s', async (example) => {
    const report = workoutReport(example, 'en')
    const { html, text } = await renderEmail('WorkoutReceived', 'en', { report })
    const body = readableText(html)
    for (const part of [
      report.headline,
      report.summary,
      report.stats.at(-1)!.value,
      report.zones?.at(-1)!.time,
      report.plan?.rows.at(-1)!.planned,
      report.efforts?.at(-1)!.value,
      report.findings.at(-1)?.text,
      report.week?.text,
      report.week?.fitnessText,
      report.next?.detail,
      report.event
    ])
      if (part) expect(body).toContain(part)
    // The plain text keeps every figure on the line of its label
    expect(text).toMatch(/^Duration \S+\s(h|min)/m)
  })

  it.each([
    [40, 'Based on your best 40-minute effort: 4:10/km'],
    [undefined, '4:10/km']
  ])('ThresholdUpdateDetected names an effort of %s minutes', async (minutes, expected) => {
    const { html } = await renderEmail('ThresholdUpdateDetected', 'en', {
      metricLabel: 'Threshold Pace',
      oldValue: '4:46',
      newValue: '4:10',
      unit: '/km',
      peakValue: '4:10',
      peakDurationMinutes: minutes
    })

    expect(readableText(html)).toContain(expected)
  })

  it('keeps the workout id of the chat link apart from the tracking parameters', async () => {
    const { html } = await renderEmail('WorkoutReceived')

    const { searchParams } = new URL(links(html).find((href) => href.includes('/chat?'))!)
    expect(searchParams.get('workoutId')).toBe('workout-1')
    expect(searchParams.get('utm_content')).toBe('cta_chat')
  })
})

it.each([
  ['en', 'Rest day'],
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
    expect(html).not.toContain('Email settings')
    expect(resolveEmailSubject('DailyRecommendation', lang)).not.toBe("Today's training")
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
      expect(body.includes('a shorter workout')).toBe(recommendation === 'PROCEED')
  }
)

/** The words of an email, without the names and data that stay as they are. */
const sentences = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /[a-z]{3}.* .*[a-z]{3}/i.test(line) && !/http|@/.test(line))

describe.each(UI_LOCALES)('email bodies in %s', (lang) => {
  it.each(Object.keys(emails).filter((template) => template !== 'MarketingBroadcast'))(
    'renders %s in full',
    async (template) => {
      const { html, text } = await renderEmail(template, lang)
      expect(html).toContain(`lang="${lang}"`)
      if (!inviting.includes(template) && !aboutWorkout.includes(template))
        expect(text).toContain('Alex')
      // A text that is missing or was given no value
      expect(html).not.toMatch(/\{\w+\}|undefined|\[object/)
      if (template.startsWith('Payment')) expect(text).toContain('EUR')
      if (['WorkoutAnalysisReady', 'TrialEndingSoon'].includes(template)) {
        expect(text).toContain('26')
        expect(text.includes('Saturday')).toBe(lang === 'en')
        expect(text).not.toContain('Friday')
      }
      if (lang === 'en') return

      const english = sentences((await renderEmail(template)).text)
      expect(english.length).toBeGreaterThan(3)
      expect(sentences(text).filter((line) => english.includes(line))).toEqual([])
      const subjectOf = (language: string) =>
        resolveEmailSubject(template, language, undefined, {
          ...emails[template],
          ...(aboutWorkout.includes(template) && { report: workoutReport('too-hard', language) })
        })
      expect(subjectOf(lang)).not.toBe(subjectOf('en'))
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

it('names the news of the workout in the subject, in the language of the athlete', () => {
  const subject = (lang: string) =>
    resolveEmailSubject('WorkoutReceived', lang, undefined, {
      workoutTitle: 'Tempo',
      report: workoutReport('too-hard', lang)
    })
  expect(subject('en')).toBe('Tempo: Harder than planned')
  expect(subject('de')).toBe('Tempo: Härter als geplant')
})

it('keeps label and value apart in the plain text', async () => {
  const { text } = await renderEmail('TeamInvite')
  expect(text).toMatch(/Your role\s+Coach\s+Invitation code\s+ABC/)
})

it('compares a new threshold only with a value that was there', async () => {
  const props = {
    workoutTitle: 'Tempo',
    metricLabel: 'Functional Threshold Power',
    newValue: 230,
    peakValue: 242,
    unit: 'W'
  }
  const read = async (oldValue: number) => {
    const localized = localizedEmailProps('ThresholdUpdateDetected', 'en', { ...props, oldValue })
    return readableText((await render('ThresholdUpdateDetected.vue', localized)).html)
  }
  expect(await read(0)).not.toMatch(/Before|→|\b0 W/)
  expect(await read(210)).toMatch(/Before\s+210 W/)
})
