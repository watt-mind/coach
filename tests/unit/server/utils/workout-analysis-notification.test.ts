import { beforeEach, describe, expect, it, vi } from 'vitest'
import { sendExpoPushToUser } from '../../../../server/utils/expo-push'
import { createUserNotification } from '../../../../server/utils/notifications'
import { prisma } from '../../../../server/utils/db'
import { announceWorkoutAnalysis } from '../../../../server/utils/workout-analysis-notification'

vi.mock('../../../../server/utils/expo-push', () => ({ sendExpoPushToUser: vi.fn() }))
vi.mock('../../../../server/utils/notifications', () => ({ createUserNotification: vi.fn() }))

vi.mock('../../../../server/utils/db', () => ({ prisma: { user: { findUnique: vi.fn() } } }))

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * 60 * 1000)
const workout = {
  id: 'w1',
  userId: 'u1',
  title: 'Tempo Ride',
  date: hoursAgo(2),
  durationSec: 3600
}

describe('announceWorkoutAnalysis', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(createUserNotification).mockResolvedValue({ id: 'n1' } as any)
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ createdAt: hoursAgo(1000) } as any)
  })

  it("sends the push that the athlete's preference controls, in their language", async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      createdAt: hoursAgo(1000),
      uiLanguage: 'de',
      language: 'English'
    } as any)
    await announceWorkoutAnalysis(workout)

    expect(sendExpoPushToUser).toHaveBeenCalledExactlyOnceWith('u1', {
      title: 'Deine Trainingsanalyse ist da',
      body: 'Zu „Tempo Ride“ gibt es eine neue Analyse.',
      type: 'WORKOUT_ANALYSIS_READY',
      path: '/activities/w1',
      notificationId: 'n1',
      extra: { workoutId: 'w1' }
    })
  })

  it('says nothing about an activity from an import of older days', async () => {
    await announceWorkoutAnalysis({ ...workout, date: hoursAgo(26) })

    expect(createUserNotification).not.toHaveBeenCalled()
    expect(sendExpoPushToUser).not.toHaveBeenCalled()
  })

  it('says nothing about what was recorded before the account existed', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ createdAt: hoursAgo(1) } as any)
    await announceWorkoutAnalysis(workout)

    expect(createUserNotification).not.toHaveBeenCalled()
    expect(sendExpoPushToUser).not.toHaveBeenCalled()
  })

  it('sends the push after a race of more than a day', async () => {
    await announceWorkoutAnalysis({
      ...workout,
      date: hoursAgo(31),
      durationSec: 20 * 3600,
      elapsedTimeSec: 30 * 3600
    })

    expect(sendExpoPushToUser).toHaveBeenCalledOnce()
  })

  it('announces an activity once', async () => {
    vi.mocked(createUserNotification).mockRejectedValue({ code: 'P2002' })

    await announceWorkoutAnalysis(workout)

    expect(vi.mocked(createUserNotification).mock.calls[0]![2]).toBe('workout-analysis:w1')
    expect(sendExpoPushToUser).not.toHaveBeenCalled()
  })
})
