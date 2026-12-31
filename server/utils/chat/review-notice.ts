import { normalizeUiLocale, type UiLocale } from '../../../shared/ui-locale'
import { prisma } from '../db'
import { createUserNotification, notificationEventId } from '../notifications'
import { AI_DATA_NOTICE_EVENT, CHAT_REVIEW_NOTICE_LINK } from './review-notice-link'

/** The mobile inbox shows two lines of the title and three of the message, so what counts is first. */
const NOTICE: Record<UiLocale, { title: string; message: string }> = {
  en: {
    title: 'Some chats are reviewed with Claude, an AI service',
    message:
      'We look for wrong or unsafe answers of the AI coach. To opt out, write to support@coachwatts.com. We first remove your name and email address as far as we can recognize them. Claude is made by Anthropic. Besides Google’s AI, the AI coach can also use Microsoft’s, which runs in the EU. More in our privacy policy.'
  },
  de: {
    title: 'Einige Chats werden mit dem KI-Dienst Claude geprüft',
    message:
      'Wir suchen nach falschen oder riskanten Antworten des Coaches. Wenn du das nicht möchtest, schreib an support@coachwatts.com. Deinen Namen und deine E-Mail-Adresse entfernen wir vorher, soweit wir sie erkennen. Claude ist von Anthropic. Neben der KI von Google kann der Coach auch die von Microsoft nutzen, die in der EU läuft. Mehr in der Datenschutzerklärung.'
  },
  es: {
    title: 'Revisamos algunos chats con Claude, un servicio de IA',
    message:
      'Buscamos respuestas erróneas o arriesgadas del entrenador. Si no quieres participar, escribe a support@coachwatts.com. Antes eliminamos tu nombre y tu correo electrónico en la medida en que los reconocemos. Claude es de Anthropic. Además de la IA de Google, el entrenador puede usar la de Microsoft, que funciona en la UE. Más información en la política de privacidad.'
  },
  fr: {
    title: 'Certaines discussions sont vérifiées avec Claude, un service d’IA',
    message:
      'Nous cherchons les réponses fausses ou risquées du coach. Pour refuser, écrivez à support@coachwatts.com. Nous supprimons d’abord votre nom et votre adresse e-mail, dans la mesure où nous les reconnaissons. Claude est un service d’Anthropic. En plus de l’IA de Google, le coach peut utiliser celle de Microsoft, qui fonctionne dans l’UE. Plus d’informations dans la politique de confidentialité.'
  },
  hu: {
    title: 'Egyes beszélgetéseket a Claude AI-szolgáltatással ellenőrzünk',
    message:
      'Az AI-edző hibás vagy kockázatos válaszait keressük. Ha nem szeretnéd, írj a support@coachwatts.com címre. A nevedet és az e-mail-címedet előtte eltávolítjuk, amennyire felismerjük őket. A Claude az Anthropic szolgáltatása. Az AI-edző a Google AI-ja mellett a Microsoftét is használhatja, amely az EU-ban fut. Bővebben az adatvédelmi tájékoztatóban.'
  },
  it: {
    title: 'Alcune chat vengono controllate con Claude, un servizio di IA',
    message:
      'Cerchiamo risposte sbagliate o rischiose del coach. Se non vuoi, scrivi a support@coachwatts.com. Prima rimuoviamo il tuo nome e il tuo indirizzo email, per quanto riusciamo a riconoscerli. Claude è di Anthropic. Oltre all’IA di Google, il coach può usare quella di Microsoft, che funziona nell’UE. Maggiori informazioni nell’informativa sulla privacy.'
  },
  ja: {
    title: '一部のチャットをAIサービス「Claude」で確認します',
    message:
      'コーチの誤った回答や危険な回答を見つけるためです。対象から外すには、support@coachwatts.com までご連絡ください。お名前とメールアドレスは、認識できる範囲で事前に削除します。ClaudeはAnthropicのサービスです。コーチはGoogleのAIに加えて、EU内で動作するMicrosoftのAIも使用することがあります。詳しくはプライバシーポリシーをご覧ください。'
  },
  nl: {
    title: 'Sommige chats controleren we met Claude, een AI-dienst',
    message:
      'We zoeken naar foute of riskante antwoorden van de coach. Wil je dat niet, schrijf dan naar support@coachwatts.com. Je naam en e-mailadres verwijderen we eerst, voor zover we ze herkennen. Claude is van Anthropic. Naast de AI van Google kan de coach ook die van Microsoft gebruiken, die in de EU draait. Meer in ons privacybeleid.'
  },
  ru: {
    title: 'Часть чатов мы проверяем с помощью ИИ-сервиса Claude',
    message:
      'Мы ищем неверные или рискованные ответы тренера. Чтобы отказаться, напишите на support@coachwatts.com. Сначала мы удаляем ваше имя и адрес электронной почты, насколько можем их распознать. Claude — сервис компании Anthropic. Помимо ИИ от Google, тренер может использовать ИИ от Microsoft, который работает в ЕС. Подробнее в политике конфиденциальности.'
  },
  zh: {
    title: '我们会使用 AI 服务 Claude 检查部分聊天',
    message:
      '目的是找出教练错误或有风险的回答。如不想参与，请写信至 support@coachwatts.com。我们会先尽可能识别并删除你的姓名和电子邮件地址。Claude 是 Anthropic 的服务。除 Google 的 AI 外，教练还可以使用在欧盟境内运行的 Microsoft AI。详情请见隐私政策。'
  }
}

/** The notice in the language of the page, which can differ from the one of the account. */
export function inPageLanguage<T extends { link: string | null }>(
  notification: T,
  lang: unknown
): T {
  const locale = normalizeUiLocale(lang)
  return locale && notification.link === CHAT_REVIEW_NOTICE_LINK
    ? { ...notification, ...NOTICE[locale] }
    : notification
}

/** Tells an athlete once who works with their data for the AI features. Never throws. */
export async function announceAiDataUse(userId: string, lang?: unknown) {
  try {
    const told = await prisma.userNotification.findUnique({
      where: { id: notificationEventId(userId, AI_DATA_NOTICE_EVENT) },
      select: { id: true }
    })
    if (told) return
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { uiLanguage: true }
    })
    if (!user) return
    await createUserNotification(
      userId,
      {
        ...NOTICE[normalizeUiLocale(lang) ?? normalizeUiLocale(user.uiLanguage) ?? 'en'],
        icon: 'i-ph-shield-check-bold',
        link: CHAT_REVIEW_NOTICE_LINK
      },
      AI_DATA_NOTICE_EVENT
    )
  } catch (error) {
    // Two requests at the same moment
    if ((error as { code?: string })?.code === 'P2002') return
    console.warn('[Notifications] Could not tell the athlete about the AI data use', {
      userId,
      error
    })
  }
}
