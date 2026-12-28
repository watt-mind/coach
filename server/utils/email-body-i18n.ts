import { normalizeUiLocale, type UiLocale } from '../../shared/ui-locale'
import de from './email-locales/de.json' with { type: 'json' }
import deQuotas from '../../app/i18n/de/quotas.json' with { type: 'json' }
import deSports from '../../app/i18n/de/common.json' with { type: 'json' }
import en from './email-locales/en.json' with { type: 'json' }
import enQuotas from '../../app/i18n/en/quotas.json' with { type: 'json' }
import enSports from '../../app/i18n/en/common.json' with { type: 'json' }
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

const packs: Record<
  UiLocale,
  { messages: typeof en; quotas: Record<string, string>; sports: Record<`sport_${string}`, string> }
> = {
  en: { messages: en, quotas: enQuotas, sports: enSports },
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

type Template = Exclude<keyof typeof en, 'common' | 'WorkoutSummary'>

const isTemplate = (template: string): template is Template =>
  template !== 'common' && template !== 'WorkoutSummary' && Object.hasOwn(en, template)

/** The texts that every email shares, such as its footer. */
export const commonEmailCopy = (language: string) =>
  packs[normalizeUiLocale(language) ?? 'en'].messages.common

/** The heading of an email doubles as its subject, unless it needs a value filled in. */
export function emailHeading(template: string, language: string) {
  if (!isTemplate(template)) return
  const { heading } = packs[normalizeUiLocale(language) ?? 'en'].messages[template]
  return heading.includes('{') ? undefined : heading
}

const THRESHOLD_CODES: Record<string, string> = {
  'Lactate Threshold Heart Rate': 'LTHR',
  'Functional Threshold Power': 'FTP',
  'Peak Heart Rate': 'HRmax',
  FTP: 'FTP',
  LTHR: 'LTHR'
}

/** The changed threshold with its sport, e.g. "Cycling FTP". */
export function thresholdName(props: Record<string, unknown>, language: string) {
  const label = String(props.metricLabel ?? '')
  const { pace } = packs[normalizeUiLocale(language) ?? 'en'].messages.ThresholdUpdateDetected
  const metric = label === 'Threshold Pace' ? pace : THRESHOLD_CODES[label]
  return [props.sportProfileName, metric].filter(Boolean).join(' ')
}

function formatDate(
  instant: string | undefined,
  fallback: string,
  lang: string,
  timeZone: string,
  options: Intl.DateTimeFormatOptions
) {
  if (!instant) return fallback
  try {
    return new Intl.DateTimeFormat(lang, { ...options, timeZone }).format(new Date(instant))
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

type Stat = { label: string; value: string; unit: string }

/** The figures of a workout, each only when the workout has it. */
function workoutStats(props: Record<string, any>, lang: UiLocale): Stat[] {
  const { common } = packs[lang].messages
  const number = new Intl.NumberFormat(lang, { maximumFractionDigits: 1 })
  const { tss, durationMinutes: minutes, distanceValue, averageWatts, averageHr } = props
  const stats: Stat[] = []
  // A recorded load of 0 is a load
  if (typeof tss === 'number')
    stats.push({ label: common.load, value: number.format(tss), unit: 'TSS' })
  if (minutes)
    stats.push({
      label: common.duration,
      value:
        minutes < 60
          ? String(minutes)
          : `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`,
      unit: minutes < 60 ? common.minutes : common.hours
    })
  if (distanceValue)
    stats.push({
      label: common.distance,
      value: number.format(distanceValue),
      unit: props.distanceUnitLabel || 'km'
    })
  if (averageWatts)
    stats.push({ label: common.power, value: number.format(averageWatts), unit: common.watts })
  else if (averageHr)
    stats.push({ label: common.heartRate, value: number.format(averageHr), unit: common.bpm })
  return stats
}

/** A value with its unit: "256 W", but "4:10/km". */
function withUnit(value: unknown, unit: string | undefined, lang: string) {
  const text = typeof value === 'number' ? new Intl.NumberFormat(lang).format(value) : String(value)
  if (!unit) return text
  return unit.startsWith('/') ? text + unit : `${text} ${unit}`
}

export function localizedEmailProps(
  template: string,
  language: string,
  props: Record<string, any>,
  timezone = 'UTC'
): Record<string, unknown> {
  // An announcement is written in English, so its frame is too
  const lang = template === 'MarketingBroadcast' ? 'en' : (normalizeUiLocale(language) ?? 'en')
  const { messages, quotas, sports } = packs[lang]
  const shared = messages.common
  const body: Record<string, string> = isTemplate(template) ? messages[template] : {}
  const result: Record<string, unknown> = { lang }
  const date = formatDate(props.trialEndInstant, props.trialEndsAt, lang, timezone, {
    weekday: 'long',
    month: 'long',
    day: 'numeric'
  })
  const title = props.workoutTitle === 'Workout' ? sports.sport_workout : props.workoutTitle
  if (template === 'WorkoutReceived') {
    result.workoutTitle = title
    // The subject is built from it, so it gets the same decimal sign.
    if (typeof props.distanceValue === 'number')
      result.distanceValue = new Intl.NumberFormat(lang, { maximumFractionDigits: 1 }).format(
        props.distanceValue
      )
  }
  if (template === 'WorkoutReceived' || template === 'WorkoutAnalysisReady')
    result.stats = workoutStats(props, lang)
  if (template === 'WorkoutAnalysisReady') {
    result.workoutTitle = title
    result.workoutDate = formatDate(props.workoutAt, props.workoutDate, lang, timezone, {
      weekday: 'long',
      month: 'short',
      day: 'numeric'
    })
    if (props.workoutType)
      result.workoutType = sports[`sport_${props.workoutType.toLowerCase()}`] ?? props.workoutType
  }
  if (template === 'AccountDeletionScheduled')
    result.requestedText = formatDate(props.requestedAt, props.requestedAt, lang, timezone, {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      timeZoneName: 'short'
    })
  if (template === 'TrialEndingSoon') {
    result.trialEndsAt = date
    const operation = (key: string) =>
      quotas['operation_' + key.replaceAll(' ', '_')] ?? messages.TrialEndingSoon.feature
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
    tier: props.tier ? props.tier.charAt(0) + props.tier.slice(1).toLowerCase() : 'Coach Watts',
    coach: props.coachName,
    team: props.teamName,
    minutes: props.peakDurationMinutes,
    metric: thresholdName(props, lang),
    ...(template === 'ThresholdUpdateDetected' && {
      old: withUnit(props.oldValue, props.unit, lang),
      new: withUnit(props.newValue, props.unit, lang),
      peak: withUnit(props.peakValue, props.unit, lang)
    }),
    amount: amount ? ' (' + amount + ')' : ''
  }
  const copy: Record<string, string> = { ...shared, ...body }
  if (!props.name || props.name === 'Athlete') copy.greeting = shared.hello
  result.copy = Object.fromEntries(
    Object.entries(copy).map(([key, message]) => [
      key,
      message.replace(/\{(\w+)\}/g, (_, field) => values[field] ?? '')
    ])
  )
  if (template === 'ThresholdUpdateDetected')
    Object.assign(result, { metric: values.metric, oldText: values.old, newText: values.new })
  return result
}

/**
 * Gives an email its texts when a worker of the version before v0.5.37 rendered it, which happens
 * during the release. Such a worker sends English users no texts and others the texts of the old
 * templates, with figures and dates that are formatted already. Can go after that release.
 */
export function completeEmailProps(template: string, props: Record<string, any>) {
  if (props.copy?.enabled) return props
  const { workoutAt: _, trialEndInstant: __, ...old } = props
  for (const key of ['tss', 'distanceValue', 'averageWatts', 'averageHr'])
    if (typeof old[key] === 'string') old[key] = Number(old[key].replace(',', '.')) || undefined
  const localized = localizedEmailProps(template, String(props.lang ?? 'en'), old)
  if (!props.copy) return { ...old, ...localized }
  const { usageHighlights, supporterHighlights, workoutType } = props
  return {
    ...old,
    ...localized,
    usageHighlights,
    supporterHighlights,
    workoutType,
    // The daily recommendation has texts of its own, which are still the same
    ...(template === 'DailyRecommendation' && {
      copy: { ...(localized.copy as object), ...props.copy }
    })
  }
}
