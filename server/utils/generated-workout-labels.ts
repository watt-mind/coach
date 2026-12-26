import en from '../../app/i18n/en/planned-workout.json' with { type: 'json' }
import de from '../../app/i18n/de/planned-workout.json' with { type: 'json' }
import es from '../../app/i18n/es/planned-workout.json' with { type: 'json' }
import fr from '../../app/i18n/fr/planned-workout.json' with { type: 'json' }
import hu from '../../app/i18n/hu/planned-workout.json' with { type: 'json' }
import it from '../../app/i18n/it/planned-workout.json' with { type: 'json' }
import ja from '../../app/i18n/ja/planned-workout.json' with { type: 'json' }
import nl from '../../app/i18n/nl/planned-workout.json' with { type: 'json' }
import ru from '../../app/i18n/ru/planned-workout.json' with { type: 'json' }
import zh from '../../app/i18n/zh/planned-workout.json' with { type: 'json' }
import { AI_LANGUAGE_TO_UI_LOCALE, type UiLocale } from '../../shared/ui-locale'

const TEXTS: Record<UiLocale, typeof en> = { en, de, es, fr, hu, it, ja, nl, ru, zh }

/**
 * The headings of a generated workout's description. It is stored as text, so they follow the
 * language that the AI writes in.
 */
export function generatedWorkoutLabels(language?: string | null) {
  const texts = TEXTS[AI_LANGUAGE_TO_UI_LOCALE[language || 'English'] ?? 'en']
  return {
    objective: texts.generated_objective,
    cues: texts.generated_cues,
    reasoning: texts.generated_reasoning
  }
}
