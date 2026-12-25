// @vitest-environment nuxt
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resetClientState } from '../../../../app/utils/reset-client-state'

const {
  clearNuxtStateMock,
  clearNuxtDataMock,
  forgetConnectLaterMock,
  clearAllComparisonMock,
  stores
} = vi.hoisted(() => ({
  clearNuxtStateMock: vi.fn(),
  clearNuxtDataMock: vi.fn(),
  forgetConnectLaterMock: vi.fn(),
  clearAllComparisonMock: vi.fn(),
  stores: {
    user: {
      user: { id: 'u1' } as any,
      profile: { id: 'p1' } as any,
      dataSyncStatus: { workouts: true } as any,
      missingFields: ['weight'],
      loading: true,
      generating: true,
      userLoading: true
    },
    activity: { recentActivity: { id: 'a1' } as any, loading: true },
    integration: { integrationStatus: {} as any, dataSyncStatus: {} as any, syncingData: true },
    recommendation: {
      todayRecommendation: {} as any,
      todayWorkouts: [{ id: 'w1' }],
      workoutsLoaded: true,
      workoutsFailed: true,
      loading: true,
      loadingWorkout: true,
      generating: true,
      generatingAdHoc: true
    },
    notification: {
      notifications: [{ id: 'n1' }],
      unreadCount: 2,
      total: 5,
      loading: true,
      error: 'err' as string | null
    },
    report: {
      reports: [{ id: 'r1' }],
      status: 'success',
      generating: true,
      currentReport: { id: 'r1' } as any
    },
    checkin: { currentCheckin: { id: 'c1' } as any, loading: true, error: 'err' as string | null }
  }
}))

mockNuxtImport('useUserStore', () => () => stores.user)
mockNuxtImport('useActivityStore', () => () => stores.activity)
mockNuxtImport('useIntegrationStore', () => () => stores.integration)
mockNuxtImport('useRecommendationStore', () => () => stores.recommendation)
mockNuxtImport('useNotificationStore', () => () => stores.notification)
mockNuxtImport('useReportStore', () => () => stores.report)
mockNuxtImport('useCheckinStore', () => () => stores.checkin)
mockNuxtImport('useWorkoutComparisonStore', () => () => ({ clearAll: clearAllComparisonMock }))
mockNuxtImport('clearNuxtState', () => clearNuxtStateMock)
mockNuxtImport('clearNuxtData', () => clearNuxtDataMock)
mockNuxtImport('forgetConnectLater', () => forgetConnectLaterMock)

describe('resetClientState', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    sessionStorage.clear()
  })

  it('clears user-scoped stores, storage keys, Nuxt state, and Nuxt data', () => {
    localStorage.setItem('training-plan-folders:scope:plans', 'all')
    localStorage.setItem('profile-banner-dismissed', 'true')
    localStorage.setItem('profile:sport-overlap-alerts', '1')
    localStorage.setItem('preferred-currency', 'eur')
    sessionStorage.setItem('architect-view-mode:plan-1', 'board')

    resetClientState()

    expect(stores.user.missingFields).toEqual([])
    expect(stores.recommendation.workoutsLoaded).toBe(false)
    expect(stores.notification.error).toBeNull()
    expect(clearAllComparisonMock).toHaveBeenCalledTimes(1)
    expect(forgetConnectLaterMock).toHaveBeenCalledTimes(1)
    expect(clearNuxtStateMock).toHaveBeenCalledWith(
      expect.arrayContaining(['onboarding-status', 'profileQuotaSummary']),
      { reset: true }
    )
    expect(clearNuxtDataMock).toHaveBeenCalledTimes(1)

    expect(localStorage.getItem('training-plan-folders:scope:plans')).toBeNull()
    expect(localStorage.getItem('profile-banner-dismissed')).toBeNull()
    expect(localStorage.getItem('profile:sport-overlap-alerts')).toBeNull()
    expect(localStorage.getItem('preferred-currency')).toBe('eur')
    expect(sessionStorage.getItem('architect-view-mode:plan-1')).toBeNull()
  })
})
