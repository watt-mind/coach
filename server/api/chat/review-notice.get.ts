import { requireAuth } from '../../utils/auth-guard'
import { announceAiDataUse, inPageLanguage } from '../../utils/chat/review-notice'
import { AI_DATA_NOTICE_EVENT, isAthleteThemselves } from '../../utils/chat/review-notice-link'
import { prisma } from '../../utils/db'
import { notificationEventId } from '../../utils/notifications'

/** The notice about the chat review, until the athlete has read it here or in the inbox. */
export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['chat:read'])
  if (!isAthleteThemselves(event)) return { notice: null }

  const { lang } = getQuery(event)
  await announceAiDataUse(user.id, lang)
  const notice = await prisma.userNotification.findUnique({
    where: { id: notificationEventId(user.id, AI_DATA_NOTICE_EVENT) },
    select: { id: true, title: true, message: true, link: true, read: true }
  })
  return { notice: notice && !notice.read ? inPageLanguage(notice, lang) : null }
})
