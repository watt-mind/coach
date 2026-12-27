import { coachNotice } from './coach-notices'
import { prisma } from './db'
import { sendExpoPushToUser } from './expo-push'
import { createUserNotification } from './notifications'
import { isRecentForNotices } from './workout-notice-age'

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
    const user = await prisma.user.findUnique({
      where: { id: workout.userId },
      select: { createdAt: true, uiLanguage: true }
    })
    if (!isRecentForNotices(workout, user?.createdAt)) return

    const { title, message } = coachNotice(
      user?.uiLanguage,
      workout.title ? { kind: 'analysis', title: workout.title } : { kind: 'analysisUntitled' }
    )
    const link = `/activities/${workout.id}`
    const notification = await createUserNotification(
      workout.userId,
      { title, message, icon: 'i-ph-chart-bar-bold', link },
      `workout-analysis:${workout.id}`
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
