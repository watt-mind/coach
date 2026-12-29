import { emailHeading, thresholdName } from './email-body-i18n'
import de from '../../app/i18n/de/email-subjects.json' with { type: 'json' }
import en from '../../app/i18n/en/email-subjects.json' with { type: 'json' }
import es from '../../app/i18n/es/email-subjects.json' with { type: 'json' }
import fr from '../../app/i18n/fr/email-subjects.json' with { type: 'json' }
import hu from '../../app/i18n/hu/email-subjects.json' with { type: 'json' }
import it from '../../app/i18n/it/email-subjects.json' with { type: 'json' }
import ja from '../../app/i18n/ja/email-subjects.json' with { type: 'json' }
import nl from '../../app/i18n/nl/email-subjects.json' with { type: 'json' }
import ru from '../../app/i18n/ru/email-subjects.json' with { type: 'json' }
import zh from '../../app/i18n/zh/email-subjects.json' with { type: 'json' }
import { dailyCopy } from './daily-recommendation-i18n'

const subjectsWithData: Record<string, typeof en> = { de, en, es, fr, hu, it, ja, nl, ru, zh }

function subjectValue(
  key: string,
  props: Record<string, unknown>,
  messages: typeof en,
  lang: string
) {
  switch (key) {
    case 'SubscriptionStarted': {
      const tier = String(props.tier ?? '')
        .trim()
        .toLowerCase()
      return tier.charAt(0).toUpperCase() + tier.slice(1)
    }
    case 'DailyRecommendation': {
      const decisions: Record<string, string> = {
        PROCEED: messages.decision_proceed,
        MODIFY: messages.decision_modify,
        'REDUCE INTENSITY': messages.decision_reduce,
        REST: messages.decision_rest,
        'OPTIONAL SESSION': messages.decision_optional
      }
      return decisions[
        String(props.recommendation ?? '')
          .trim()
          .toUpperCase()
          .replaceAll('_', ' ')
      ]
    }
    case 'WorkoutReceived': {
      const workout =
        props.distanceValue && props.distanceUnitLabel
          ? `${props.distanceValue} ${props.distanceUnitLabel}`
          : props.workoutTitle
      const firstName = String(props.name ?? '')
        .trim()
        .split(/\s+/)[0]
      return workout && firstName && firstName !== 'Athlete' ? `${firstName}, ${workout}` : workout
    }
    case 'WorkoutAnalysisReady':
      return props.workoutTitle
    case 'ThresholdUpdateDetected':
      return thresholdName(props, lang)
    case 'CoachInvite':
      return props.coachName
    case 'TeamInvite':
      return props.teamName
  }
}

export function resolveEmailSubject(
  templateKey: string,
  lang?: string | null,
  fallbackSubject?: string,
  props: Record<string, unknown> = {}
): string {
  const normLang = (lang || 'en').toLowerCase().slice(0, 2)
  if (templateKey === 'MarketingBroadcast' && fallbackSubject) return fallbackSubject
  const messages = subjectsWithData[normLang] ?? en
  const value = subjectValue(templateKey, props, messages, normLang)
  if (value) {
    return messages[templateKey as keyof typeof en].replace('{value}', () =>
      String(value).replace(/[\r\n]+/g, ' ')
    )
  }
  if (templateKey === 'DailyRecommendation')
    return dailyCopy[normLang as keyof typeof dailyCopy]?.subject ?? dailyCopy.en.subject

  return emailHeading(templateKey, normLang) ?? (fallbackSubject || 'Coach Watts')
}
