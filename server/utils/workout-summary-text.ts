import { normalizeUiLocale } from '../../shared/ui-locale'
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

const texts = { en, de, es, fr, hu, it, ja, nl, ru, zh }

export type SummaryKey = keyof typeof en.WorkoutSummary

/** The sentences about a workout that are put together from its numbers, in one language. */
export function workoutSummaryText(language?: string | null) {
  const lang = normalizeUiLocale(language || 'en') || 'en'
  const messages = texts[lang].WorkoutSummary
  const numbers = new Intl.NumberFormat(lang, { maximumFractionDigits: 1, useGrouping: false })
  // A small loss rounds to minus zero, which would be written "-0"
  const format = (value: number) => numbers.format(value === 0 ? 0 : value)

  const say = (key: SummaryKey, params: Record<string, string | number> = {}) =>
    messages[key].replace(/\{(\w+)\}/g, (_, name) => {
      const value = params[name] ?? ''
      return typeof value === 'number' ? format(value) : value
    })

  return Object.assign(say, {
    signed: (value: number) => `${value >= 0 ? '+' : ''}${format(value)}`,
    number: format
  })
}

export type SummaryText = ReturnType<typeof workoutSummaryText>
