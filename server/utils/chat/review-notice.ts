import { normalizeUiLocale, type UiLocale } from '../../../shared/ui-locale'
import { prisma } from '../db'
import { createUserNotification, notificationEventId } from '../notifications'
import { AI_DATA_NOTICE_EVENT, CHAT_REVIEW_NOTICE_LINK } from './review-notice-link'

const NOTICE: Record<UiLocale, { title: string; message: string }> = {
  en: {
    title: 'How we use AI with your data',
    message:
      'Two changes. Besides Google’s AI, the coach can now use Microsoft’s, which runs in the EU. And to find wrong or unsafe answers, we review a selection of chats with Claude, an AI service of Anthropic, after removing your name and email address. You can opt out of the review: see our privacy policy.'
  },
  de: {
    title: 'Wie wir KI mit deinen Daten nutzen',
    message:
      'Zwei Änderungen: Neben der KI von Google kann der Coach jetzt auch die von Microsoft nutzen, die in der EU läuft. Und um falsche oder unsichere Antworten zu finden, prüfen wir ausgewählte Chats mit Claude, einem KI-Dienst von Anthropic. Deinen Namen und deine E-Mail-Adresse entfernen wir vorher. Du kannst der Prüfung widersprechen: siehe Datenschutzerklärung.'
  },
  es: {
    title: 'Cómo usamos la IA con tus datos',
    message:
      'Dos cambios. Además de la IA de Google, el entrenador ahora puede usar la de Microsoft, que funciona en la UE. Y para encontrar respuestas erróneas o poco seguras, revisamos una selección de chats con Claude, un servicio de IA de Anthropic, tras eliminar tu nombre y tu correo electrónico. Puedes negarte a la revisión: consulta la política de privacidad.'
  },
  fr: {
    title: 'Comment nous utilisons l’IA avec vos données',
    message:
      'Deux changements. En plus de l’IA de Google, le coach peut désormais utiliser celle de Microsoft, qui fonctionne dans l’UE. Et pour repérer les réponses fausses ou risquées, nous examinons une sélection de discussions avec Claude, un service d’IA d’Anthropic, après avoir supprimé votre nom et votre adresse e-mail. Vous pouvez refuser cet examen : consultez la politique de confidentialité.'
  },
  hu: {
    title: 'Hogyan használunk AI-t az adataiddal',
    message:
      'Két változás. Az edző a Google AI-ja mellett mostantól a Microsoftét is használhatja, amely az EU-ban fut. A hibás vagy nem biztonságos válaszok kiszűréséhez pedig néhány beszélgetést átnézünk a Claude-dal, az Anthropic AI-szolgáltatásával. A nevedet és az e-mail-címedet előtte eltávolítjuk. Kérheted, hogy a tieidet hagyjuk ki: lásd az adatvédelmi tájékoztatót.'
  },
  it: {
    title: 'Come usiamo l’IA con i tuoi dati',
    message:
      'Due novità. Oltre all’IA di Google, il coach ora può usare quella di Microsoft, che funziona nell’UE. E per trovare risposte sbagliate o poco sicure, esaminiamo una selezione di chat con Claude, un servizio di IA di Anthropic, dopo aver rimosso il tuo nome e il tuo indirizzo email. Puoi rifiutare l’esame: consulta l’informativa sulla privacy.'
  },
  ja: {
    title: 'AIでのデータの利用について',
    message:
      '変更点は2つあります。コーチはGoogleのAIに加えて、EU内で動作するMicrosoftのAIも使用できるようになりました。また、誤った回答や安全でない回答を見つけるため、一部のチャットをAnthropicのAIサービス「Claude」で確認します。お名前とメールアドレスは事前に削除します。確認の対象から外すこともできます。詳しくはプライバシーポリシーをご覧ください。'
  },
  nl: {
    title: 'Hoe we AI met je gegevens gebruiken',
    message:
      'Twee wijzigingen. Naast de AI van Google kan de coach nu ook die van Microsoft gebruiken, die in de EU draait. En om foute of onveilige antwoorden te vinden, bekijken we een selectie van chats met Claude, een AI-dienst van Anthropic, nadat we je naam en e-mailadres hebben verwijderd. Je kunt die controle weigeren: zie ons privacybeleid.'
  },
  ru: {
    title: 'Как мы используем ИИ с вашими данными',
    message:
      'Два изменения. Помимо ИИ от Google, тренер теперь может использовать ИИ от Microsoft, который работает в ЕС. А чтобы находить неверные или небезопасные ответы, мы проверяем часть чатов с помощью Claude, ИИ-сервиса компании Anthropic, предварительно удалив имя и адрес электронной почты. От проверки можно отказаться: подробности в политике конфиденциальности.'
  },
  zh: {
    title: '我们如何将 AI 用于你的数据',
    message:
      '有两项变化。除 Google 的 AI 外，教练现在还可以使用在欧盟境内运行的 Microsoft AI。此外，为了发现错误或不安全的回答，我们会在删除你的姓名和电子邮件地址后，使用 Anthropic 的 AI 服务 Claude 检查部分聊天。你可以选择不参与检查，详情请见隐私政策。'
  }
}

/** Tells an athlete once who works with their data for the AI features. Never throws. */
export async function announceAiDataUse(userId: string) {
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
        ...NOTICE[normalizeUiLocale(user.uiLanguage) ?? 'en'],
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
