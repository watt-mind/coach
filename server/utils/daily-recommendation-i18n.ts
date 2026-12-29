import { commonEmailCopy } from './email-body-i18n'
import { AI_LANGUAGE_TO_UI_LOCALE, normalizeUiLocale } from '../../shared/ui-locale'

export function dailyRecommendationLocale(
  user?: { uiLanguage?: string | null; language?: string | null } | null
) {
  const ui = normalizeUiLocale(user?.uiLanguage)
  if (ui && ui !== 'en') return ui
  return AI_LANGUAGE_TO_UI_LOCALE[user?.language ?? ''] ?? 'en'
}

export const dailyCopy = {
  en: {
    lang: 'en',
    subject: "Today's training",
    ready: "Today's recommendation is ready",
    greeting: 'Hi {name},',
    athlete: 'Athlete',
    intro: 'Based on your latest training and recovery signals.',
    why: 'Why',
    short: 'If time is tight',
    tip: 'Try an easy version lasting {time}. Consistency matters more than perfection.',
    cta: 'See your options for today',
    proceed: 'Proceed as planned',
    modify: 'Modify workout',
    reduce_intensity: 'Reduce intensity',
    rest: 'Rest day',
    optional_session: 'Optional session'
  },
  de: {
    lang: 'de',
    subject: 'Heutiges Training',
    ready: 'Deine Empfehlung für heute ist da',
    greeting: 'Hallo {name},',
    athlete: 'Sportler',
    intro: 'Auf Grundlage deiner letzten Trainings- und Erholungsdaten.',
    why: 'Warum jetzt?',
    short: 'Wenn die Zeit knapp ist',
    tip: 'Trainiere {time} locker. Regelmäßigkeit zählt mehr als Perfektion.',
    cta: 'Alle Trainingsoptionen ansehen',
    proceed: 'Wie geplant trainieren',
    modify: 'Training anpassen',
    reduce_intensity: 'Intensität reduzieren',
    rest: 'Ruhetag',
    optional_session: 'Optionale Einheit'
  },
  es: {
    lang: 'es',
    subject: 'Entrenamiento de hoy',
    ready: 'Tu recomendación de hoy está lista',
    greeting: 'Hola, {name}:',
    athlete: 'deportista',
    intro: 'Basado en tus últimos datos de entrenamiento y recuperación.',
    why: 'Por qué ahora',
    short: 'Si tienes poco tiempo',
    tip: 'Haz una versión suave de {time}. La constancia importa más que la perfección.',
    cta: 'Ver todas las opciones de entrenamiento',
    proceed: 'Seguir el plan',
    modify: 'Modificar la sesión',
    reduce_intensity: 'Reducir la intensidad',
    rest: 'Descansar',
    optional_session: 'Sesión opcional'
  },
  fr: {
    lang: 'fr',
    subject: 'Entraînement du jour',
    ready: 'Votre recommandation du jour est prête',
    greeting: 'Bonjour {name},',
    athlete: 'athlète',
    intro: 'Selon vos dernières données d’entraînement et de récupération.',
    why: 'Pourquoi maintenant',
    short: 'Si vous manquez de temps',
    tip: 'Faites une séance facile de {time}. La régularité compte plus que la perfection.',
    cta: 'Voir toutes les séances possibles',
    proceed: 'Suivre le programme',
    modify: 'Adapter la séance',
    reduce_intensity: 'Réduire l’intensité',
    rest: 'Repos',
    optional_session: 'Séance facultative'
  },
  hu: {
    lang: 'hu',
    subject: 'Mai edzésajánlás',
    ready: 'Elkészült a mai ajánlásod',
    greeting: 'Szia, {name}!',
    athlete: 'Sportoló',
    intro: 'A legutóbbi edzéseid és regenerációs adataid alapján.',
    why: 'Miért most?',
    short: 'Ha kevés az időd',
    tip: 'Egy könnyű edzés is elég. Időtartam: {time}. A rendszeresség fontosabb a tökéletességnél.',
    cta: 'Az összes edzéslehetőség',
    proceed: 'Edzés a terv szerint',
    modify: 'Edzés módosítása',
    reduce_intensity: 'Intenzitás csökkentése',
    rest: 'Pihenés',
    optional_session: 'Választható edzés'
  },
  it: {
    lang: 'it',
    subject: 'Allenamento di oggi',
    ready: 'Il consiglio di oggi è pronto',
    greeting: 'Ciao {name},',
    athlete: 'atleta',
    intro: 'In base ai tuoi ultimi dati di allenamento e recupero.',
    why: 'Perché adesso',
    short: 'Se hai poco tempo',
    tip: 'Fai una versione leggera di {time}. La costanza conta più della perfezione.',
    cta: 'Vedi tutte le opzioni di allenamento',
    proceed: 'Segui il piano',
    modify: 'Modifica la sessione',
    reduce_intensity: 'Riduci l’intensità',
    rest: 'Riposo',
    optional_session: 'Sessione facoltativa'
  },
  ja: {
    lang: 'ja',
    subject: '今日のトレーニング',
    ready: '今日の提案が届きました',
    greeting: '{name}さん、こんにちは。',
    athlete: 'アスリート',
    intro: '最近のトレーニングと回復のデータに基づく提案です。',
    why: '今行う理由',
    short: '時間がない場合',
    tip: '{time}の軽い運動にしましょう。完璧を目指すよりも継続が大切です。',
    cta: 'すべての選択肢を見る',
    proceed: '予定どおりに実施',
    modify: '内容を変更',
    reduce_intensity: '強度を下げる',
    rest: '休養',
    optional_session: '任意のセッション'
  },
  nl: {
    lang: 'nl',
    subject: 'Training van vandaag',
    ready: 'Je advies voor vandaag staat klaar',
    greeting: 'Hallo {name},',
    athlete: 'sporter',
    intro: 'Gebaseerd op je laatste trainings- en herstelgegevens.',
    why: 'Waarom nu',
    short: 'Als je weinig tijd hebt',
    tip: 'Doe een rustige training van {time}. Regelmaat is belangrijker dan perfectie.',
    cta: 'Bekijk alle trainingsopties',
    proceed: 'Volg het plan',
    modify: 'Pas de training aan',
    reduce_intensity: 'Verlaag de intensiteit',
    rest: 'Rust',
    optional_session: 'Optionele training'
  },
  ru: {
    lang: 'ru',
    subject: 'Сегодняшняя тренировка',
    ready: 'Рекомендация на сегодня готова',
    greeting: 'Здравствуйте, {name}!',
    athlete: 'спортсмен',
    intro: 'На основе последних данных о тренировках и восстановлении.',
    why: 'Почему сейчас',
    short: 'Если мало времени',
    tip: 'Выберите лёгкую тренировку на {time}. Регулярность важнее идеального выполнения.',
    cta: 'Все варианты тренировки',
    proceed: 'Следовать плану',
    modify: 'Изменить тренировку',
    reduce_intensity: 'Снизить интенсивность',
    rest: 'Отдых',
    optional_session: 'Необязательная тренировка'
  },
  zh: {
    lang: 'zh',
    subject: '今日训练',
    ready: '今日训练建议已生成',
    greeting: '{name}，你好！',
    athlete: '运动员',
    intro: '根据你最近的训练和恢复数据制定。',
    why: '推荐原因',
    short: '时间紧张时',
    tip: '可以轻松训练{time}。坚持比完美更重要。',
    cta: '查看所有训练选项',
    proceed: '按计划训练',
    modify: '调整训练',
    reduce_intensity: '降低强度',
    rest: '休息',
    optional_session: '可选训练'
  }
}
export function dailyRecommendationCopy(language: string | null | undefined, decision: string) {
  const copy = dailyCopy[normalizeUiLocale(language) ?? 'en']
  const labels: Record<string, string> = {
    PROCEED: copy.proceed,
    MODIFY: copy.modify,
    'REDUCE INTENSITY': copy.reduce_intensity,
    REST: copy.rest,
    'OPTIONAL SESSION': copy.optional_session
  }
  const label = labels[decision] ?? decision
  return { ...copy, label }
}

export function dailyEmailProps(language: string, props: Record<string, unknown>) {
  const copy = dailyRecommendationCopy(language, String(props.recommendation))
  const day = typeof props.localDay === 'string' ? new Date(props.localDay) : null
  const date =
    day && Number.isFinite(+day)
      ? new Intl.DateTimeFormat(copy.lang, {
          timeZone: 'UTC',
          weekday: 'long',
          month: 'short',
          day: 'numeric'
        }).format(day)
      : props.date
  const minutes = new Intl.NumberFormat(copy.lang, {
    style: 'unit',
    unit: 'minute',
    unitDisplay: 'long'
  })
  const time = minutes.formatRange(20, 30)
  return {
    lang: copy.lang,
    date,
    recommendation: copy.label,
    showShortWorkout: props.recommendation === 'PROCEED',
    copy: {
      ...commonEmailCopy(copy.lang),
      ...copy,
      greeting: copy.greeting.replace('{name}', () => String(props.name || copy.athlete)),
      tip: copy.tip.replace('{time}', time)
    }
  }
}
