import { normalizeUiLocale, type UiLocale } from '../../shared/ui-locale'
import de from './email-locales/de.json' with { type: 'json' }
import deQuotas from '../../app/i18n/de/quotas.json' with { type: 'json' }
import deSports from '../../app/i18n/de/common.json' with { type: 'json' }
import es from './email-locales/es.json' with { type: 'json' }
import esQuotas from '../../app/i18n/es/quotas.json' with { type: 'json' }
import esSports from '../../app/i18n/es/common.json' with { type: 'json' }
import fr from './email-locales/fr.json' with { type: 'json' }
import frQuotas from '../../app/i18n/fr/quotas.json' with { type: 'json' }
import frSports from '../../app/i18n/fr/common.json' with { type: 'json' }
import hu from './email-locales/hu.json' with { type: 'json' }
import huQuotas from '../../app/i18n/hu/quotas.json' with { type: 'json' }
import huSports from '../../app/i18n/hu/common.json' with { type: 'json' }
import it from './email-locales/it.json' with { type: 'json' }
import itQuotas from '../../app/i18n/it/quotas.json' with { type: 'json' }
import itSports from '../../app/i18n/it/common.json' with { type: 'json' }
import ja from './email-locales/ja.json' with { type: 'json' }
import jaQuotas from '../../app/i18n/ja/quotas.json' with { type: 'json' }
import jaSports from '../../app/i18n/ja/common.json' with { type: 'json' }
import nl from './email-locales/nl.json' with { type: 'json' }
import nlQuotas from '../../app/i18n/nl/quotas.json' with { type: 'json' }
import nlSports from '../../app/i18n/nl/common.json' with { type: 'json' }
import ru from './email-locales/ru.json' with { type: 'json' }
import ruQuotas from '../../app/i18n/ru/quotas.json' with { type: 'json' }
import ruSports from '../../app/i18n/ru/common.json' with { type: 'json' }
import zh from './email-locales/zh.json' with { type: 'json' }
import zhQuotas from '../../app/i18n/zh/quotas.json' with { type: 'json' }
import zhSports from '../../app/i18n/zh/common.json' with { type: 'json' }

type BodyLocale = Exclude<UiLocale, 'en'>
const packs: Record<
  BodyLocale,
  { messages: typeof de; quotas: Record<string, string>; sports: Record<`sport_${string}`, string> }
> = {
  de: { messages: de, quotas: deQuotas, sports: deSports },
  es: { messages: es, quotas: esQuotas, sports: esSports },
  fr: { messages: fr, quotas: frQuotas, sports: frSports },
  hu: { messages: hu, quotas: huQuotas, sports: huSports },
  it: { messages: it, quotas: itQuotas, sports: itSports },
  ja: { messages: ja, quotas: jaQuotas, sports: jaSports },
  nl: { messages: nl, quotas: nlQuotas, sports: nlSports },
  ru: { messages: ru, quotas: ruQuotas, sports: ruSports },
  zh: { messages: zh, quotas: zhQuotas, sports: zhSports }
}

type Template = Exclude<keyof typeof de, 'common' | 'WorkoutSummary'>

function bodyPack(template: string, language: string) {
  const lang = normalizeUiLocale(language)
  if (!lang || lang === 'en' || template === 'common' || !Object.hasOwn(de, template)) return
  const { messages, quotas, sports } = packs[lang]
  return { lang, quotas, sports, shared: messages.common, body: messages[template as Template] }
}

export function translatedHeading(template: string, language: string) {
  const heading = bodyPack(template, language)?.body.heading
  return heading?.includes('{') ? undefined : heading
}

function formatDate(
  instant: string | undefined,
  fallback: string,
  lang: string,
  timeZone: string,
  month: 'short' | 'long'
) {
  if (!instant) return fallback
  const date = new Date(instant)
  const options: Intl.DateTimeFormatOptions = { weekday: 'long', month, day: 'numeric', timeZone }
  try {
    return new Intl.DateTimeFormat(lang, options).format(date)
  } catch {
    return fallback
  }
}

const features: Record<string, string> = {
  'Daily check-ins': 'daily_checkin',
  'Activity recommendations': 'activity_recommendation',
  'Workout analysis': 'workout_analysis',
  'AI chat': 'chat'
}

export function localizedEmailProps(
  template: string,
  language: string,
  props: Record<string, any>,
  timezone = 'UTC'
): Record<string, unknown> {
  const pack = bodyPack(template, language)
  if (!pack) return {}
  const { lang, body, shared, quotas, sports } = pack
  const result: Record<string, unknown> = { lang }
  const date = formatDate(props.trialEndInstant, props.trialEndsAt, lang, timezone, 'long')
  const title = props.workoutTitle === 'Workout' ? sports.sport_workout : props.workoutTitle
  if (template === 'WorkoutReceived') {
    result.workoutTitle = title
    // The subject is built from these too, so it gets the same decimal sign.
    const number = new Intl.NumberFormat(lang, { maximumFractionDigits: 1 })
    for (const key of [
      'distanceValue',
      'durationMinutes',
      'tss',
      'normalizedPower',
      'averageWatts',
      'averageHr'
    ]) {
      if (typeof props[key] === 'number') result[key] = number.format(props[key])
    }
  }
  if (template === 'WorkoutAnalysisReady') {
    result.workoutTitle = title
    result.workoutDate = formatDate(props.workoutAt, props.workoutDate, lang, timezone, 'short')
    if (props.workoutType)
      result.workoutType = sports[`sport_${props.workoutType.toLowerCase()}`] ?? props.workoutType
  }
  if (template === 'TrialEndingSoon') {
    result.trialEndsAt = date
    const operation = (key: string) =>
      quotas['operation_' + key.replaceAll(' ', '_')] ??
      packs[lang].messages.TrialEndingSoon.feature
    result.usageHighlights = props.usageHighlights?.map(
      (item: { operation: string; count: number }) => ({
        ...item,
        operation: operation(item.operation)
      })
    )
    result.supporterHighlights = props.supporterHighlights?.map(
      ({ label, value }: { label: string; value: string }) => {
        const [count, window] = value.split('/')
        const period =
          window === 'day'
            ? quotas.window_day
            : window === 'week'
              ? quotas.window_7_days
              : quotas.window_4_hours
        return { label: operation(features[label] ?? label), value: count + '/' + period }
      }
    )
  }
  const amount = String(props.amount ?? '').replace(
    /^(\d+)\.(\d{2}) /,
    (_, major, minor) =>
      new Intl.NumberFormat(lang, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(
        Number(major + '.' + minor)
      ) + ' '
  )
  const values: Record<string, string> = {
    date,
    name: props.name,
    title,
    tier: props.tier || 'Coach Watts',
    amount: amount ? ' (' + amount + ')' : ''
  }
  const messages = { ...shared, ...body }
  if (!props.name || props.name === 'Athlete') messages.greeting = shared.hello
  result.copy = Object.fromEntries(
    Object.entries(messages).map(([key, message]) => [
      key,
      message.replace(/\{(\w+)\}/g, (_, field) => values[field] ?? '')
    ])
  )
  return result
}
