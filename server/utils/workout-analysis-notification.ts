import { coachNotice } from './coach-notices'
import { sendExpoPushToUser } from './expo-push'
import { createUserNotification } from './notifications'

/** Older activities come from a first sync or a backfill, which must not ring the phone. */
const PUSH_LOOKBACK_MS = 24 * 60 * 60 * 1000

/** Tells the athlete, once per activity, that its automatic analysis is there. Never throws. */
export async function announceWorkoutAnalysis(
  workout: { id: string; userId: string; title: string | null; date: Date },
  language?: string | null
) {
  try {
    const { title, message } = coachNotice(
      language,
      workout.title ? { kind: 'analysis', title: workout.title } : { kind: 'analysisUntitled' }
    )
    const link = `/activities/${workout.id}`
    const notification = await createUserNotification(
      workout.userId,
      { title, message, icon: 'i-ph-chart-bar-bold', link },
      `workout-analysis:${workout.id}`
    )
    if (Date.now() - workout.date.getTime() > PUSH_LOOKBACK_MS) return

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
