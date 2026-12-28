import type { Prisma } from '@prisma/client'
import { coachNotice } from './coach-notices'
import { prisma } from './db'
import { sendExpoPushToUser } from './expo-push'
import { createUserNotification, notificationEventId } from './notifications'
import { isRecentForNotices } from './workout-notice-age'

const analysisEvent = (workoutId: string) => `workout-analysis:${workoutId}`

/** Its link would open nothing once the activity is deleted. */
export async function removeWorkoutAnalysisNotices(
  tx: Prisma.TransactionClient,
  userId: string,
  workoutIds: string[]
) {
  const ids = workoutIds.map((id) => notificationEventId(userId, analysisEvent(id)))
  await tx.userNotification.deleteMany({ where: { userId, id: { in: ids } } })
}

/**
 * Tells the athlete, once per activity, that the automatic analysis of a recent one is there. Never
 * throws.
 */
export async function announceWorkoutAnalysis(workout: {
  id: string
  userId: string
  title: string | null
  date: Date
  durationSec: number
  elapsedTimeSec?: number | null
}) {
  try {
    if (!isRecentForNotices(workout)) return

    const user = await prisma.user.findUnique({
      where: { id: workout.userId },
      select: { uiLanguage: true }
    })
    const { title, message } = coachNotice(
      user?.uiLanguage,
      workout.title ? { kind: 'analysis', title: workout.title } : { kind: 'analysisUntitled' }
    )
    const link = `/activities/${workout.id}`
    const notification = await createUserNotification(
      workout.userId,
      { title, message, icon: 'i-ph-chart-bar-bold', link },
      analysisEvent(workout.id)
    )
    await sendExpoPushToUser(workout.userId, {
      title,
      body: message,
      type: 'WORKOUT_ANALYSIS_READY',
      path: link,
      notificationId: notification.id,
      extra: { workoutId: workout.id }
    })
  } catch (error) {
    // The activity was announced before
    if ((error as { code?: string })?.code === 'P2002') return
    console.warn('[WorkoutAnalysis] Could not announce the analysis', {
      workoutId: workout.id,
      error
    })
  }
}
