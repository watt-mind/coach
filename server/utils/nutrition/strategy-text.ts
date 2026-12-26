import de from '../../../app/i18n/de/nutrition.json' with { type: 'json' }
import en from '../../../app/i18n/en/nutrition.json' with { type: 'json' }
import es from '../../../app/i18n/es/nutrition.json' with { type: 'json' }
import fr from '../../../app/i18n/fr/nutrition.json' with { type: 'json' }
import hu from '../../../app/i18n/hu/nutrition.json' with { type: 'json' }
import it from '../../../app/i18n/it/nutrition.json' with { type: 'json' }
import ja from '../../../app/i18n/ja/nutrition.json' with { type: 'json' }
import nl from '../../../app/i18n/nl/nutrition.json' with { type: 'json' }
import ru from '../../../app/i18n/ru/nutrition.json' with { type: 'json' }
import zh from '../../../app/i18n/zh/nutrition.json' with { type: 'json' }
import { dailyRecommendationLocale } from '../daily-recommendation-i18n'

const messages: Record<string, typeof en> = { de, en, es, fr, hu, it, ja, nl, ru, zh }

/** The strategy texts in the athlete's language. */
export function strategyText(
  user?: { uiLanguage?: string | null; language?: string | null } | null
) {
  return messages[dailyRecommendationLocale(user)] ?? en
}
