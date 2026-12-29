import { normalizeUiLocale, type UiLocale } from '../../shared/ui-locale'

/** The access that ends when an email address gets confirmed, see auth-account-linking.ts. */
export type EndedAccess =
  | 'sessions'
  | 'appTokens'
  | 'apiKeys'
  | 'telegram'
  | 'coachingInvites'
  | 'coaches'
  | 'teams'
  | 'shareLinks'
  | 'methods'

type TicketStatus = 'OPEN' | 'IN_PROGRESS' | 'NEED_MORE_INFO' | 'RESOLVED' | 'CLOSED'

interface Texts {
  /** `{name}` is the threshold with its sport, such as "Cycling FTP". */
  thresholdTitle: string
  thresholdChanged: string
  thresholdFirst: string
  thresholdsTitle: string
  thresholdsMessage: string
  supportReply: string
  supportStatus: Record<TicketStatus, string>
  supportTicket: string
  accessTitle: string
  accessMessage: string
  accessSteps: Record<EndedAccess, string>
}

/** Stored and pushed as text, so written in the language of the person's app. */
const TEXTS: Record<UiLocale, Texts> = {
  en: {
    thresholdTitle: 'New estimate: {name}',
    thresholdChanged:
      'A recent activity suggests {new} instead of {old}. Check the value and apply it if it looks right.',
    thresholdFirst:
      'A recent activity suggests {new}. Check the value and apply it if it looks right.',
    thresholdsTitle: 'New estimates from your activity',
    thresholdsMessage: '{names}. Check the values and apply those that look right.',
    supportReply: 'New reply from support',
    supportStatus: {
      OPEN: 'Your support request is open again',
      IN_PROGRESS: 'We are working on your support request',
      NEED_MORE_INFO: 'We need more information from you',
      RESOLVED: 'Your support request is solved',
      CLOSED: 'Your support request is closed'
    },
    supportTicket: 'Your request: "{title}"',
    accessTitle: 'Some access needs to be renewed',
    accessMessage:
      'Your email address is now confirmed, and access from before then has ended. To renew it: {steps}.',
    accessSteps: {
      sessions: 'sign in again on your other browsers',
      appTokens: 'sign in again in the mobile app and connected apps',
      apiKeys: 'create new API keys',
      telegram: 'connect Telegram again in your app settings',
      coachingInvites: 'send your coaching invite or request again',
      coaches: 'invite your coach again',
      teams: 'join your team again',
      shareLinks: 'create new share links',
      methods: 'link your earlier login methods again in your profile settings'
    }
  },
  de: {
    thresholdTitle: 'Neue Schätzung: {name}',
    thresholdChanged:
      'Eine aktuelle Aktivität spricht für {new} statt {old}. Prüfe den Wert und übernimm ihn, wenn er passt.',
    thresholdFirst:
      'Eine aktuelle Aktivität spricht für {new}. Prüfe den Wert und übernimm ihn, wenn er passt.',
    thresholdsTitle: 'Neue Schätzungen aus deiner Aktivität',
    thresholdsMessage: '{names}. Prüfe die Werte und übernimm, was passt.',
    supportReply: 'Neue Antwort vom Support',
    supportStatus: {
      OPEN: 'Deine Supportanfrage ist wieder offen',
      IN_PROGRESS: 'Wir arbeiten an deiner Supportanfrage',
      NEED_MORE_INFO: 'Wir brauchen noch Informationen von dir',
      RESOLVED: 'Deine Supportanfrage ist gelöst',
      CLOSED: 'Deine Supportanfrage ist geschlossen'
    },
    supportTicket: 'Deine Anfrage: „{title}“',
    accessTitle: 'Einige Zugänge müssen erneuert werden',
    accessMessage:
      'Deine E-Mail-Adresse ist jetzt bestätigt, und frühere Zugänge sind beendet. So erneuerst du sie: {steps}.',
    accessSteps: {
      sessions: 'melde dich in deinen anderen Browsern neu an',
      appTokens: 'melde dich in der mobilen App und in verbundenen Apps neu an',
      apiKeys: 'erstelle neue API-Schlüssel',
      telegram: 'verbinde Telegram in den App-Einstellungen neu',
      coachingInvites: 'sende deine Coaching-Einladung oder -Anfrage erneut',
      coaches: 'lade deinen Coach erneut ein',
      teams: 'tritt deinem Team wieder bei',
      shareLinks: 'erstelle neue Freigabelinks',
      methods: 'verknüpfe deine früheren Anmeldemethoden in den Profileinstellungen neu'
    }
  },
  es: {
    thresholdTitle: 'Nueva estimación: {name}',
    thresholdChanged:
      'Una actividad reciente apunta a {new} en lugar de {old}. Revisa el valor y aplícalo si te parece correcto.',
    thresholdFirst:
      'Una actividad reciente apunta a {new}. Revisa el valor y aplícalo si te parece correcto.',
    thresholdsTitle: 'Nuevas estimaciones de tu actividad',
    thresholdsMessage: '{names}. Revisa los valores y aplica los que te parezcan correctos.',
    supportReply: 'Nueva respuesta de soporte',
    supportStatus: {
      OPEN: 'Tu solicitud de soporte vuelve a estar abierta',
      IN_PROGRESS: 'Estamos trabajando en tu solicitud de soporte',
      NEED_MORE_INFO: 'Necesitamos más información',
      RESOLVED: 'Tu solicitud de soporte está resuelta',
      CLOSED: 'Tu solicitud de soporte está cerrada'
    },
    supportTicket: 'Tu solicitud: «{title}»',
    accessTitle: 'Hay accesos que debes renovar',
    accessMessage:
      'Tu dirección de correo está confirmada y los accesos anteriores han terminado. Para renovarlos: {steps}.',
    accessSteps: {
      sessions: 'inicia sesión de nuevo en tus otros navegadores',
      appTokens: 'inicia sesión de nuevo en la aplicación móvil y en las aplicaciones conectadas',
      apiKeys: 'crea nuevas claves de API',
      telegram: 'conecta Telegram de nuevo en los ajustes de aplicaciones',
      coachingInvites: 'envía de nuevo tu invitación o solicitud de entrenamiento',
      coaches: 'invita de nuevo a tu entrenador',
      teams: 'únete de nuevo a tu equipo',
      shareLinks: 'crea nuevos enlaces para compartir',
      methods: 'vincula de nuevo tus métodos de acceso anteriores en los ajustes del perfil'
    }
  },
  fr: {
    thresholdTitle: 'Nouvelle estimation : {name}',
    thresholdChanged:
      'Une activité récente indique {new} au lieu de {old}. Vérifiez la valeur et appliquez-la si elle vous semble juste.',
    thresholdFirst:
      'Une activité récente indique {new}. Vérifiez la valeur et appliquez-la si elle vous semble juste.',
    thresholdsTitle: 'Nouvelles estimations d’après votre activité',
    thresholdsMessage:
      '{names}. Vérifiez les valeurs et appliquez celles qui vous semblent justes.',
    supportReply: 'Nouvelle réponse du support',
    supportStatus: {
      OPEN: 'Votre demande de support est de nouveau ouverte',
      IN_PROGRESS: 'Nous traitons votre demande de support',
      NEED_MORE_INFO: 'Nous avons besoin de plus d’informations',
      RESOLVED: 'Votre demande de support est résolue',
      CLOSED: 'Votre demande de support est fermée'
    },
    supportTicket: 'Votre demande : « {title} »',
    accessTitle: 'Certains accès doivent être renouvelés',
    accessMessage:
      'Votre adresse e-mail est confirmée et les accès antérieurs ont pris fin. Pour les renouveler : {steps}.',
    accessSteps: {
      sessions: 'reconnectez-vous dans vos autres navigateurs',
      appTokens: 'reconnectez-vous dans l’application mobile et les applications connectées',
      apiKeys: 'créez de nouvelles clés API',
      telegram: 'reconnectez Telegram dans les paramètres des applications',
      coachingInvites: 'renvoyez votre invitation ou demande de coaching',
      coaches: 'invitez de nouveau votre coach',
      teams: 'rejoignez de nouveau votre équipe',
      shareLinks: 'créez de nouveaux liens de partage',
      methods:
        'associez de nouveau vos anciennes méthodes de connexion dans les paramètres du profil'
    }
  },
  hu: {
    thresholdTitle: 'Új becslés: {name}',
    thresholdChanged:
      'Egy friss tevékenységed alapján {new} lehet a helyes érték {old} helyett. Nézd meg, és ha jónak tűnik, alkalmazd.',
    thresholdFirst:
      'Egy friss tevékenységed alapján {new} lehet a helyes érték. Nézd meg, és ha jónak tűnik, alkalmazd.',
    thresholdsTitle: 'Új becslések a tevékenységed alapján',
    thresholdsMessage: '{names}. Nézd meg az értékeket, és alkalmazd, amelyik jónak tűnik.',
    supportReply: 'Új válasz az ügyfélszolgálattól',
    supportStatus: {
      OPEN: 'A segítségkérésed újra nyitva van',
      IN_PROGRESS: 'Dolgozunk a segítségkéréseden',
      NEED_MORE_INFO: 'További információra van szükségünk tőled',
      RESOLVED: 'A segítségkérésed megoldódott',
      CLOSED: 'A segítségkérésedet lezártuk'
    },
    supportTicket: 'A kérésed: „{title}”',
    accessTitle: 'Néhány hozzáférést meg kell újítanod',
    accessMessage:
      'Az e-mail-címed mostantól megerősített, a korábbi hozzáférések megszűntek. A megújításhoz: {steps}.',
    accessSteps: {
      sessions: 'jelentkezz be újra a többi böngésződben',
      appTokens: 'jelentkezz be újra a mobilalkalmazásban és a csatlakoztatott alkalmazásokban',
      apiKeys: 'hozz létre új API-kulcsokat',
      telegram: 'csatlakoztasd újra a Telegramot az alkalmazások beállításainál',
      coachingInvites: 'küldd el újra az edzői meghívódat vagy kérésedet',
      coaches: 'hívd meg újra az edződet',
      teams: 'csatlakozz újra a csapatodhoz',
      shareLinks: 'hozz létre új megosztási linkeket',
      methods: 'kapcsold össze újra a korábbi bejelentkezési módjaidat a profilbeállításokban'
    }
  },
  it: {
    thresholdTitle: 'Nuova stima: {name}',
    thresholdChanged:
      'Un’attività recente indica {new} invece di {old}. Controlla il valore e applicalo se ti sembra giusto.',
    thresholdFirst:
      'Un’attività recente indica {new}. Controlla il valore e applicalo se ti sembra giusto.',
    thresholdsTitle: 'Nuove stime dalla tua attività',
    thresholdsMessage: '{names}. Controlla i valori e applica quelli che ti sembrano giusti.',
    supportReply: 'Nuova risposta dal supporto',
    supportStatus: {
      OPEN: 'La tua richiesta di supporto è di nuovo aperta',
      IN_PROGRESS: 'Stiamo lavorando alla tua richiesta di supporto',
      NEED_MORE_INFO: 'Ci servono altre informazioni',
      RESOLVED: 'La tua richiesta di supporto è risolta',
      CLOSED: 'La tua richiesta di supporto è chiusa'
    },
    supportTicket: 'La tua richiesta: «{title}»',
    accessTitle: 'Alcuni accessi vanno rinnovati',
    accessMessage:
      'Il tuo indirizzo email è ora confermato e gli accessi precedenti sono terminati. Per rinnovarli: {steps}.',
    accessSteps: {
      sessions: 'accedi di nuovo negli altri browser',
      appTokens: 'accedi di nuovo nell’app mobile e nelle app collegate',
      apiKeys: 'crea nuove chiavi API',
      telegram: 'collega di nuovo Telegram nelle impostazioni delle app',
      coachingInvites: 'invia di nuovo il tuo invito o la tua richiesta di coaching',
      coaches: 'invita di nuovo il tuo coach',
      teams: 'unisciti di nuovo alla tua squadra',
      shareLinks: 'crea nuovi link di condivisione',
      methods: 'collega di nuovo i metodi di accesso precedenti nelle impostazioni del profilo'
    }
  },
  ja: {
    thresholdTitle: '新しい推定値：{name}',
    thresholdChanged:
      '最近のアクティビティから、{old}ではなく{new}と推定されます。値を確認し、妥当であれば適用してください。',
    thresholdFirst:
      '最近のアクティビティから、{new}と推定されます。値を確認し、妥当であれば適用してください。',
    thresholdsTitle: 'アクティビティからの新しい推定値',
    thresholdsMessage: '{names}。値を確認し、妥当なものを適用してください。',
    supportReply: 'サポートから新しい返信があります',
    supportStatus: {
      OPEN: 'サポートへのお問い合わせを再開しました',
      IN_PROGRESS: 'サポートへのお問い合わせに対応中です',
      NEED_MORE_INFO: '追加の情報が必要です',
      RESOLVED: 'サポートへのお問い合わせが解決しました',
      CLOSED: 'サポートへのお問い合わせを終了しました'
    },
    supportTicket: 'お問い合わせ：「{title}」',
    accessTitle: '一部のアクセスの更新が必要です',
    accessMessage:
      'メールアドレスが確認され、それ以前のアクセスは終了しました。更新するには、次の操作をしてください：{steps}。',
    accessSteps: {
      sessions: '他のブラウザで再度ログインする',
      appTokens: 'モバイルアプリと連携アプリで再度ログインする',
      apiKeys: '新しいAPIキーを作成する',
      telegram: 'アプリの設定でTelegramを再接続する',
      coachingInvites: 'コーチングの招待またはリクエストを再送する',
      coaches: 'コーチを再度招待する',
      teams: 'チームに再度参加する',
      shareLinks: '新しい共有リンクを作成する',
      methods: 'プロフィール設定で以前のログイン方法を再度連携する'
    }
  },
  nl: {
    thresholdTitle: 'Nieuwe schatting: {name}',
    thresholdChanged:
      'Een recente activiteit wijst op {new} in plaats van {old}. Controleer de waarde en pas die toe als die klopt.',
    thresholdFirst:
      'Een recente activiteit wijst op {new}. Controleer de waarde en pas die toe als die klopt.',
    thresholdsTitle: 'Nieuwe schattingen uit je activiteit',
    thresholdsMessage: '{names}. Controleer de waarden en pas toe wat klopt.',
    supportReply: 'Nieuw antwoord van support',
    supportStatus: {
      OPEN: 'Je supportverzoek is weer open',
      IN_PROGRESS: 'We werken aan je supportverzoek',
      NEED_MORE_INFO: 'We hebben meer informatie van je nodig',
      RESOLVED: 'Je supportverzoek is opgelost',
      CLOSED: 'Je supportverzoek is gesloten'
    },
    supportTicket: 'Je verzoek: ‘{title}’',
    accessTitle: 'Sommige toegang moet worden vernieuwd',
    accessMessage:
      'Je e-mailadres is nu bevestigd en eerdere toegang is beëindigd. Zo vernieuw je die: {steps}.',
    accessSteps: {
      sessions: 'log opnieuw in op je andere browsers',
      appTokens: 'log opnieuw in op de mobiele app en gekoppelde apps',
      apiKeys: 'maak nieuwe API-sleutels',
      telegram: 'koppel Telegram opnieuw in je app-instellingen',
      coachingInvites: 'verstuur je coachingsuitnodiging of -verzoek opnieuw',
      coaches: 'nodig je coach opnieuw uit',
      teams: 'word opnieuw lid van je team',
      shareLinks: 'maak nieuwe deellinks',
      methods: 'koppel je eerdere inlogmethoden opnieuw in je profielinstellingen'
    }
  },
  ru: {
    thresholdTitle: 'Новая оценка: {name}',
    thresholdChanged:
      'Недавняя активность указывает на {new} вместо {old}. Проверьте значение и примените его, если оно верное.',
    thresholdFirst:
      'Недавняя активность указывает на {new}. Проверьте значение и примените его, если оно верное.',
    thresholdsTitle: 'Новые оценки по вашей активности',
    thresholdsMessage: '{names}. Проверьте значения и примените верные.',
    supportReply: 'Новый ответ поддержки',
    supportStatus: {
      OPEN: 'Ваше обращение в поддержку снова открыто',
      IN_PROGRESS: 'Мы работаем над вашим обращением',
      NEED_MORE_INFO: 'Нам нужны уточнения от вас',
      RESOLVED: 'Ваше обращение в поддержку решено',
      CLOSED: 'Ваше обращение в поддержку закрыто'
    },
    supportTicket: 'Ваше обращение: «{title}»',
    accessTitle: 'Часть доступа нужно обновить',
    accessMessage:
      'Ваш адрес почты подтверждён, и прежний доступ прекращён. Чтобы его обновить: {steps}.',
    accessSteps: {
      sessions: 'войдите снова в других браузерах',
      appTokens: 'войдите снова в мобильном приложении и подключённых приложениях',
      apiKeys: 'создайте новые API-ключи',
      telegram: 'снова подключите Telegram в настройках приложений',
      coachingInvites: 'отправьте приглашение или запрос тренеру ещё раз',
      coaches: 'пригласите тренера ещё раз',
      teams: 'снова вступите в команду',
      shareLinks: 'создайте новые ссылки для общего доступа',
      methods: 'снова привяжите прежние способы входа в настройках профиля'
    }
  },
  zh: {
    thresholdTitle: '新的估算值：{name}',
    thresholdChanged: '根据最近的一项活动，估算值为 {new}，而不是 {old}。请查看，如果合适就应用。',
    thresholdFirst: '根据最近的一项活动，估算值为 {new}。请查看，如果合适就应用。',
    thresholdsTitle: '根据你的活动得出的新估算值',
    thresholdsMessage: '{names}。请查看这些数值，并应用合适的。',
    supportReply: '客服有新回复',
    supportStatus: {
      OPEN: '你的支持请求已重新打开',
      IN_PROGRESS: '我们正在处理你的支持请求',
      NEED_MORE_INFO: '我们需要你提供更多信息',
      RESOLVED: '你的支持请求已解决',
      CLOSED: '你的支持请求已关闭'
    },
    supportTicket: '你的请求：“{title}”',
    accessTitle: '部分访问权限需要更新',
    accessMessage: '你的邮箱地址现已确认，之前的访问权限已失效。如需恢复：{steps}。',
    accessSteps: {
      sessions: '在其他浏览器上重新登录',
      appTokens: '在手机应用和已连接的应用中重新登录',
      apiKeys: '创建新的 API 密钥',
      telegram: '在应用设置中重新连接 Telegram',
      coachingInvites: '重新发送教练邀请或请求',
      coaches: '重新邀请你的教练',
      teams: '重新加入你的团队',
      shareLinks: '创建新的分享链接',
      methods: '在个人资料设置中重新关联之前的登录方式'
    }
  }
}

type Language = string | null | undefined

const textsFor = (language: Language) => TEXTS[normalizeUiLocale(language) ?? 'en']

const fill = (text: string, values: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (_match, key) => values[key] ?? '')

/** A threshold that a workout suggests. It only counts once the athlete applies it. */
export function thresholdNotice(
  language: Language,
  threshold: { name: string; old: string | null; new: string }
) {
  const texts = textsFor(language)
  return {
    title: fill(texts.thresholdTitle, { name: threshold.name }),
    message: fill(threshold.old === null ? texts.thresholdFirst : texts.thresholdChanged, {
      old: threshold.old ?? '',
      new: threshold.new
    })
  }
}

/** One notification for all thresholds that a workout suggests. `names` hold their new values. */
export function thresholdsNotice(language: Language, names: string[]) {
  const texts = textsFor(language)
  return {
    title: texts.thresholdsTitle,
    message: fill(texts.thresholdsMessage, { names: names.join(', ') })
  }
}

export function supportNotice(
  language: Language,
  ticketTitle: string,
  /** Without one, support has written a reply. */
  status?: TicketStatus
) {
  const texts = textsFor(language)
  return {
    title: status ? texts.supportStatus[status] : texts.supportReply,
    message: fill(texts.supportTicket, { title: ticketTitle })
  }
}

export function accessEndedNotice(language: Language, ended: EndedAccess[]) {
  const texts = textsFor(language)
  const steps = ended.map((key) => texts.accessSteps[key]).join('; ')
  return { title: texts.accessTitle, message: fill(texts.accessMessage, { steps }) }
}
