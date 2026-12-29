import en from '../../app/i18n/en/coaching-requests.json' with { type: 'json' }
import de from '../../app/i18n/de/coaching-requests.json' with { type: 'json' }
import es from '../../app/i18n/es/coaching-requests.json' with { type: 'json' }
import fr from '../../app/i18n/fr/coaching-requests.json' with { type: 'json' }
import hu from '../../app/i18n/hu/coaching-requests.json' with { type: 'json' }
import it from '../../app/i18n/it/coaching-requests.json' with { type: 'json' }
import ja from '../../app/i18n/ja/coaching-requests.json' with { type: 'json' }
import nl from '../../app/i18n/nl/coaching-requests.json' with { type: 'json' }
import ru from '../../app/i18n/ru/coaching-requests.json' with { type: 'json' }
import zh from '../../app/i18n/zh/coaching-requests.json' with { type: 'json' }
import type { UiLocale } from '../../shared/ui-locale'
import { UI_LOCALES } from '../../shared/ui-locale'
import type { ProactiveAlert } from './proactive-alerts'

type NoticeKind = 'weekly' | 'proposal' | 'analysis' | 'analysisUntitled' | ProactiveAlert['kind']
type NoticeText = { title: string; message: string }

/** Notifications are stored as text, so they are written in the language of the athlete's app. */
const NOTICES: Record<UiLocale, Record<NoticeKind, NoticeText>> = {
  en: {
    analysis: {
      title: 'Your workout analysis is ready',
      message: '"{title}" has a new analysis.'
    },
    analysisUntitled: {
      title: 'Your workout analysis is ready',
      message: 'One of your activities has a new analysis.'
    },
    proposal: {
      title: 'A suggestion for your plan',
      message:
        'Coach Watts suggests a small change to your plan. Look at it on Today and decide with one tap.'
    },
    weekly: {
      title: 'Your weekly summary is ready',
      message: 'See how your training and recovery went this week and what to focus on next.'
    },
    load: {
      title: 'Your training load is rising fast',
      message:
        'The last 7 days were {percent}% above your usual week. An easy day or two now helps you absorb it.'
    },
    hrv: {
      title: 'Your HRV is lower than usual',
      message:
        'It was clearly below your normal range three times in a row. Keep today easy and see how you feel.'
    },
    sleep: {
      title: 'Three short nights in a row',
      message:
        'You slept about {hours} hours a night, less than you usually do. Consider an easier day and an early night.'
    },
    missed: {
      title: '{count} key sessions missed',
      message:
        "They were planned for the last 7 days. You don't have to catch up on them. Check your plan and move or drop what no longer fits."
    }
  },
  de: {
    analysis: {
      title: 'Deine Trainingsanalyse ist da',
      message: 'Zu „{title}“ gibt es eine neue Analyse.'
    },
    analysisUntitled: {
      title: 'Deine Trainingsanalyse ist da',
      message: 'Zu einer deiner Aktivitäten gibt es eine neue Analyse.'
    },
    proposal: {
      title: 'Ein Vorschlag für deinen Plan',
      message:
        'Coach Watts schlägt eine kleine Änderung an deinem Plan vor. Sieh sie dir auf „Heute“ an und entscheide mit einem Klick.'
    },
    weekly: {
      title: 'Deine Wochenübersicht ist da',
      message:
        'Sieh dir an, wie Training und Erholung diese Woche liefen und worauf es als Nächstes ankommt.'
    },
    load: {
      title: 'Deine Trainingsbelastung steigt schnell',
      message:
        'Die letzten 7 Tage lagen {percent} % über deiner üblichen Woche. Ein oder zwei lockere Tage helfen dir jetzt, das zu verarbeiten.'
    },
    hrv: {
      title: 'Deine HRV ist niedriger als sonst',
      message:
        'Sie lag dreimal in Folge deutlich unter deinem Normalbereich. Lass es heute locker angehen und achte darauf, wie du dich fühlst.'
    },
    sleep: {
      title: 'Drei kurze Nächte in Folge',
      message:
        'Du hast etwa {hours} Stunden pro Nacht geschlafen, weniger als sonst. Plane einen leichteren Tag ein und geh früh schlafen.'
    },
    missed: {
      title: '{count} wichtige Einheiten verpasst',
      message:
        'Sie waren für die letzten 7 Tage geplant. Du musst sie nicht nachholen. Schau in deinen Plan und verschiebe oder streiche, was nicht mehr passt.'
    }
  },
  es: {
    analysis: {
      title: 'El análisis de tu entrenamiento está listo',
      message: '«{title}» tiene un nuevo análisis.'
    },
    analysisUntitled: {
      title: 'El análisis de tu entrenamiento está listo',
      message: 'Una de tus actividades tiene un nuevo análisis.'
    },
    proposal: {
      title: 'Una sugerencia para tu plan',
      message:
        'Coach Watts propone un pequeño cambio en tu plan. Míralo en «Hoy» y decide con un toque.'
    },
    weekly: {
      title: 'Tu resumen semanal está listo',
      message:
        'Mira cómo fueron tu entrenamiento y tu recuperación esta semana y en qué centrarte ahora.'
    },
    load: {
      title: 'Tu carga de entrenamiento sube rápido',
      message:
        'Los últimos 7 días estuvieron un {percent} % por encima de tu semana habitual. Uno o dos días suaves te ayudarán a asimilarlo.'
    },
    hrv: {
      title: 'Tu VFC está más baja de lo habitual',
      message:
        'Ha estado claramente por debajo de tu rango normal tres veces seguidas. Tómate el día con calma y observa cómo te sientes.'
    },
    sleep: {
      title: 'Tres noches cortas seguidas',
      message:
        'Has dormido unas {hours} horas por noche, menos de lo habitual. Plantéate un día más suave y acuéstate pronto.'
    },
    missed: {
      title: '{count} sesiones clave sin hacer',
      message:
        'Estaban planificadas para los últimos 7 días. No hace falta recuperarlas. Revisa tu plan y mueve o quita lo que ya no encaje.'
    }
  },
  fr: {
    analysis: {
      title: 'L’analyse de votre séance est prête',
      message: '« {title} » a une nouvelle analyse.'
    },
    analysisUntitled: {
      title: 'L’analyse de votre séance est prête',
      message: 'L’une de vos activités a une nouvelle analyse.'
    },
    proposal: {
      title: 'Une suggestion pour votre plan',
      message:
        'Coach Watts propose une petite modification de votre plan. Consultez-la sur « Aujourd’hui » et décidez en un clic.'
    },
    weekly: {
      title: 'Votre bilan hebdomadaire est prêt',
      message:
        'Découvrez comment se sont passés votre entraînement et votre récupération cette semaine, et sur quoi vous concentrer ensuite.'
    },
    load: {
      title: 'Votre charge d’entraînement augmente vite',
      message:
        'Les 7 derniers jours ont dépassé votre semaine habituelle de {percent} %. Un ou deux jours faciles vous aideront à l’assimiler.'
    },
    hrv: {
      title: 'Votre VFC est plus basse que d’habitude',
      message:
        'Elle est nettement sous votre plage normale trois fois de suite. Allez-y doucement aujourd’hui et soyez à l’écoute de vos sensations.'
    },
    sleep: {
      title: 'Trois nuits courtes de suite',
      message:
        'Vous avez dormi environ {hours} heures par nuit, moins que d’habitude. Envisagez une journée plus facile et couchez-vous tôt.'
    },
    missed: {
      title: '{count} séances clés manquées',
      message:
        'Elles étaient prévues ces 7 derniers jours. Inutile de les rattraper. Consultez votre plan et déplacez ou supprimez ce qui ne convient plus.'
    }
  },
  hu: {
    analysis: {
      title: 'Elkészült az edzésed elemzése',
      message: 'Új elemzés készült ehhez: „{title}”.'
    },
    analysisUntitled: {
      title: 'Elkészült az edzésed elemzése',
      message: 'Új elemzés készült az egyik edzésedhez.'
    },
    proposal: {
      title: 'Javaslat a tervedhez',
      message:
        'A Coach Watts egy kis módosítást javasol a tervedben. Nézd meg a „Ma” oldalon, és dönts egyetlen érintéssel.'
    },
    weekly: {
      title: 'Elkészült a heti összefoglalód',
      message:
        'Nézd meg, hogyan alakult a héten az edzésed és a regenerációd, és mire érdemes most figyelned.'
    },
    load: {
      title: 'Gyorsan nő az edzésterhelésed',
      message:
        'Az utolsó 7 nap {percent}%-kal volt a szokásos heted felett. Egy-két könnyű nap most segít feldolgozni.'
    },
    hrv: {
      title: 'A HRV-d alacsonyabb a szokásosnál',
      message:
        'Egymás után háromszor volt jóval a normál tartományod alatt. Ma vedd könnyebbre, és figyeld, hogy érzed magad.'
    },
    sleep: {
      title: 'Három rövid éjszaka egymás után',
      message:
        'Éjszakánként nagyjából {hours} órát aludtál, kevesebbet a szokásosnál. Jól jöhet egy könnyebb nap és egy korai lefekvés.'
    },
    missed: {
      title: '{count} fontos edzés kimaradt',
      message:
        'Az elmúlt 7 napra voltak tervezve. Nem kell bepótolnod őket. Nézd meg a tervedet, és helyezd át vagy töröld, ami már nem fér bele.'
    }
  },
  it: {
    analysis: {
      title: 'L’analisi del tuo allenamento è pronta',
      message: '«{title}» ha una nuova analisi.'
    },
    analysisUntitled: {
      title: 'L’analisi del tuo allenamento è pronta',
      message: 'Una delle tue attività ha una nuova analisi.'
    },
    proposal: {
      title: 'Un suggerimento per il tuo piano',
      message:
        'Coach Watts propone una piccola modifica al piano. Guardala in «Oggi» e decidi con un tocco.'
    },
    weekly: {
      title: 'Il tuo riepilogo settimanale è pronto',
      message:
        'Scopri come sono andati allenamento e recupero questa settimana e su cosa concentrarti adesso.'
    },
    load: {
      title: 'Il tuo carico di allenamento sale in fretta',
      message:
        'Gli ultimi 7 giorni hanno superato del {percent}% la tua settimana abituale. Uno o due giorni facili ti aiutano ad assimilarlo.'
    },
    hrv: {
      title: 'La tua HRV è più bassa del solito',
      message:
        'È stata nettamente sotto il tuo intervallo normale per tre volte di fila. Oggi vacci piano e osserva come ti senti.'
    },
    sleep: {
      title: 'Tre notti corte di fila',
      message:
        'Hai dormito circa {hours} ore a notte, meno del solito. Valuta una giornata più leggera e vai a letto presto.'
    },
    missed: {
      title: '{count} sessioni chiave saltate',
      message:
        'Erano previste negli ultimi 7 giorni. Non serve recuperarle. Controlla il piano e sposta o elimina ciò che non va più bene.'
    }
  },
  ja: {
    analysis: {
      title: 'ワークアウトの分析が完了しました',
      message: '「{title}」の新しい分析があります。'
    },
    analysisUntitled: {
      title: 'ワークアウトの分析が完了しました',
      message: 'アクティビティの新しい分析があります。'
    },
    proposal: {
      title: 'プランへの提案があります',
      message:
        'Coach Wattsがプランの小さな変更を提案しています。「今日」で確認し、ワンタップで決められます。'
    },
    weekly: {
      title: '週間サマリーができました',
      message: '今週のトレーニングと回復の振り返りと、次に意識したいことを確認しましょう。'
    },
    load: {
      title: 'トレーニング負荷が急に増えています',
      message:
        '直近7日間は、いつもの週より{percent}%高い負荷でした。ここで1～2日軽めにすると、体になじみやすくなります。'
    },
    hrv: {
      title: 'HRVがいつもより低くなっています',
      message:
        '3回続けて普段の範囲を大きく下回りました。今日は軽めにして、体調の変化を見てください。'
    },
    sleep: {
      title: '短い睡眠が3晩続いています',
      message:
        '1晩あたり約{hours}時間で、いつもより短めです。今日は軽めにして、早めに休みましょう。'
    },
    missed: {
      title: '重要なセッションが{count}件未実施です',
      message:
        '直近7日間に予定されていたものです。取り戻す必要はありません。プランを確認し、合わなくなったものは移動か削除をしてください。'
    }
  },
  nl: {
    analysis: {
      title: 'Je trainingsanalyse is klaar',
      message: '‘{title}’ heeft een nieuwe analyse.'
    },
    analysisUntitled: {
      title: 'Je trainingsanalyse is klaar',
      message: 'Een van je activiteiten heeft een nieuwe analyse.'
    },
    proposal: {
      title: 'Een voorstel voor je plan',
      message:
        'Coach Watts stelt een kleine aanpassing van je plan voor. Bekijk die op ‘Vandaag’ en beslis met één tik.'
    },
    weekly: {
      title: 'Je weekoverzicht staat klaar',
      message:
        'Bekijk hoe je training en herstel deze week gingen en waar je je nu op kunt richten.'
    },
    load: {
      title: 'Je trainingsbelasting stijgt snel',
      message:
        'De afgelopen 7 dagen lagen {percent}% boven je gebruikelijke week. Een of twee rustige dagen helpen je om dit te verwerken.'
    },
    hrv: {
      title: 'Je HRV is lager dan normaal',
      message:
        'Die lag drie keer op rij duidelijk onder je normale bereik. Doe vandaag rustig aan en let op hoe je je voelt.'
    },
    sleep: {
      title: 'Drie korte nachten op rij',
      message:
        'Je sliep ongeveer {hours} uur per nacht, minder dan normaal. Overweeg een rustigere dag en ga op tijd naar bed.'
    },
    missed: {
      title: '{count} belangrijke sessies gemist',
      message:
        'Ze stonden voor de afgelopen 7 dagen gepland. Je hoeft ze niet in te halen. Bekijk je plan en verplaats of schrap wat niet meer past.'
    }
  },
  ru: {
    analysis: {
      title: 'Анализ тренировки готов',
      message: 'Готов новый анализ: «{title}».'
    },
    analysisUntitled: {
      title: 'Анализ тренировки готов',
      message: 'Готов новый анализ одной из активностей.'
    },
    proposal: {
      title: 'Предложение по вашему плану',
      message:
        'Coach Watts предлагает небольшое изменение плана. Посмотрите его на странице «Сегодня» и решите одним нажатием.'
    },
    weekly: {
      title: 'Итоги недели готовы',
      message:
        'Посмотрите, как прошли тренировки и восстановление на этой неделе и на чём сосредоточиться дальше.'
    },
    load: {
      title: 'Тренировочная нагрузка быстро растёт',
      message:
        'Последние 7 дней были на {percent}% тяжелее вашей обычной недели. Один-два лёгких дня помогут её усвоить.'
    },
    hrv: {
      title: 'Ваша ВСР ниже обычной',
      message:
        'Она три раза подряд была заметно ниже вашей нормы. Сегодня лучше тренироваться легко и следить за самочувствием.'
    },
    sleep: {
      title: 'Три короткие ночи подряд',
      message:
        'Вы спали примерно по {hours} ч за ночь, меньше обычного. Подумайте о более лёгком дне и ложитесь пораньше.'
    },
    missed: {
      title: 'Пропущено ключевых тренировок: {count}',
      message:
        'Они были запланированы на последние 7 дней. Навёрстывать их не нужно. Откройте план и перенесите или удалите то, что уже не подходит.'
    }
  },
  zh: {
    analysis: {
      title: '你的训练分析已生成',
      message: '“{title}”有新的分析。'
    },
    analysisUntitled: {
      title: '你的训练分析已生成',
      message: '你的一项活动有新的分析。'
    },
    proposal: {
      title: '对你计划的建议',
      message: 'Coach Watts 建议对你的计划做一个小调整。请在“今天”页面查看，一键决定。'
    },
    weekly: {
      title: '你的每周总结已生成',
      message: '看看本周的训练和恢复情况，以及接下来的重点。'
    },
    load: {
      title: '你的训练负荷上升很快',
      message: '过去 7 天比你平常一周高出 {percent}%。现在安排一两天轻松训练，有助于身体吸收。'
    },
    hrv: {
      title: '你的 HRV 低于平常',
      message: '已连续三次明显低于你的正常范围。今天放轻松，留意身体感受。'
    },
    sleep: {
      title: '连续三晚睡眠不足',
      message: '你每晚约睡 {hours} 小时，少于平常。可以考虑今天轻松一些，并早点休息。'
    },
    missed: {
      title: '错过了 {count} 次关键训练',
      message: '它们原定在过去 7 天内完成。不必补练。请查看你的计划，移动或删除不再合适的内容。'
    }
  }
}

const toLocale = (language?: string | null): UiLocale =>
  UI_LOCALES.find((locale) => locale === language) ?? 'en'

/** The text of a notification that the coach sends without being asked. */
export function coachNotice(
  language: string | null | undefined,
  notice:
    | { kind: 'weekly' | 'proposal' | 'analysisUntitled' }
    | { kind: 'analysis'; title: string }
    | ProactiveAlert
): NoticeText {
  const locale = toLocale(language)
  const { title, message } = NOTICES[locale][notice.kind]
  const fill = (text: string) =>
    text.replace(/\{(\w+)\}/g, (_match, name) =>
      ((notice as Record<string, unknown>)[name] as number | string).toLocaleString(locale)
    )
  return { title: fill(title), message: fill(message) }
}

const requestMessages = { en, de, es, fr, hu, it, ja, nl, ru, zh } satisfies Record<
  UiLocale,
  typeof en
>

export function coachingRequestNotice(
  language: string | null | undefined,
  kind: 'requested' | 'approved' | 'declined',
  sender?: string | null
): NoticeText {
  const messages = requestMessages[toLocale(language)]
  const name = sender?.trim()
  return {
    title: messages[`${kind}_title`],
    message: name
      ? messages[`${kind}_message`].replace('{name}', () => name)
      : messages[`${kind}_anonymous`]
  }
}
