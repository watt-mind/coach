import { normalizeUiLocale } from '../../shared/ui-locale'
import { zoneLabel } from '../../shared/zone-label'
import en from './email-locales/en.json' with { type: 'json' }
import de from './email-locales/de.json' with { type: 'json' }
import es from './email-locales/es.json' with { type: 'json' }
import fr from './email-locales/fr.json' with { type: 'json' }
import hu from './email-locales/hu.json' with { type: 'json' }
import it from './email-locales/it.json' with { type: 'json' }
import ja from './email-locales/ja.json' with { type: 'json' }
import nl from './email-locales/nl.json' with { type: 'json' }
import ru from './email-locales/ru.json' with { type: 'json' }
import zh from './email-locales/zh.json' with { type: 'json' }
import enWorkout from '../../app/i18n/en/workout.json' with { type: 'json' }
import deWorkout from '../../app/i18n/de/workout.json' with { type: 'json' }
import esWorkout from '../../app/i18n/es/workout.json' with { type: 'json' }
import frWorkout from '../../app/i18n/fr/workout.json' with { type: 'json' }
import huWorkout from '../../app/i18n/hu/workout.json' with { type: 'json' }
import itWorkout from '../../app/i18n/it/workout.json' with { type: 'json' }
import jaWorkout from '../../app/i18n/ja/workout.json' with { type: 'json' }
import nlWorkout from '../../app/i18n/nl/workout.json' with { type: 'json' }
import ruWorkout from '../../app/i18n/ru/workout.json' with { type: 'json' }
import zhWorkout from '../../app/i18n/zh/workout.json' with { type: 'json' }

const texts = { en, de, es, fr, hu, it, ja, nl, ru, zh }
const workoutTexts: Record<keyof typeof texts, Record<string, string>> = {
  en: enWorkout,
  de: deWorkout,
  es: esWorkout,
  fr: frWorkout,
  hu: huWorkout,
  it: itWorkout,
  ja: jaWorkout,
  nl: nlWorkout,
  ru: ruWorkout,
  zh: zhWorkout
}

export type WorkoutEmailKey = keyof typeof en.WorkoutReport | keyof typeof en.common

/** The sentences about a workout that are put together from its numbers, in one language. */
export function workoutEmailText(language?: string | null) {
  const lang = normalizeUiLocale(language || 'en') || 'en'
  const messages: Record<string, string> = { ...texts[lang].common, ...texts[lang].WorkoutReport }
  const numbers = new Intl.NumberFormat(lang, { maximumFractionDigits: 1 })
  // A small loss rounds to minus zero, which would be written "-0"
  const format = (value: number) => numbers.format(value === 0 ? 0 : value)

  const say = (key: WorkoutEmailKey, params: Record<string, string | number> = {}) =>
    messages[key]!.replace(/\{(\w+)\}/g, (_, name) => {
      const value = params[name] ?? ''
      return typeof value === 'number' ? format(value) : value
    })

  return Object.assign(say, {
    signed: (value: number) =>
      value > 0 ? `+${format(value)}` : format(value).replace('-', '\u2212'),
    number: format,
    /** Puts sentences one after the other; Japanese and Chinese leave no space between them. */
    sentences: (...texts: Array<string | undefined>) =>
      texts.filter(Boolean).join(lang === 'ja' || lang === 'zh' ? '' : ' '),
    zone: (name: string) => zoneLabel(name, (key) => workoutTexts[lang][key])
  })
}

export type WorkoutEmailText = ReturnType<typeof workoutEmailText>
