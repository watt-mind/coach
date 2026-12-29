// @vitest-environment nuxt

import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useUserStore } from '../../../../app/stores/user'

mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))
mockNuxtImport('useAppTranslate', () => () => ({ t: (key: string) => key }))
mockNuxtImport('useUserRuns', () => () => ({ refresh: vi.fn() }))
const taskFailed = vi.hoisted(() => new Map<string, (run: any) => Promise<void>>())
mockNuxtImport('useUserRunsState', () => () => ({
  onTaskCompleted: vi.fn(),
  onTaskFailed: (id: string, callback: any) => taskFailed.set(id, callback)
}))

describe('useUserStore Pinia Store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    vi.stubGlobal('$fetch', vi.fn())
  })

  it('preserves later map saves when an earlier request fails', async () => {
    const store = useUserStore()
    store.user = { dashboardSettings: { mapLayoutMode: 'default' } } as any
    let fail!: (error: Error) => void
    vi.stubGlobal(
      '$fetch',
      vi
        .fn()
        .mockReturnValueOnce(
          new Promise((_, reject) => {
            fail = reject
          })
        )
        .mockResolvedValue({})
    )
    const first = store.updateDashboardSettings({ mapSelectedStreams: ['hr'] })
    await store.updateDashboardSettings({ mapLayoutMode: 'chart-focus' })
    fail(new Error('offline'))
    await expect(first).rejects.toThrow('offline')
    expect(store.user?.dashboardSettings).toEqual({ mapLayoutMode: 'chart-focus' })
  })
  it('rolls back only the failed fitness chart after another chart saves', async () => {
    const store = useUserStore()
    store.user = { dashboardSettings: { fitnessCharts: { sleep: { max: 7 } } } } as any
    let fail!: (error: Error) => void
    vi.stubGlobal(
      '$fetch',
      vi
        .fn()
        .mockReturnValueOnce(
          new Promise((_, reject) => {
            fail = reject
          })
        )
        .mockResolvedValue({})
    )
    const first = store.updateDashboardSettings({ fitnessCharts: { sleep: { max: 8 } } })
    await store.updateDashboardSettings({ fitnessCharts: { hr: { max: 190 } } })
    fail(new Error('offline'))
    await expect(first).rejects.toThrow('offline')
    expect(store.user?.dashboardSettings.fitnessCharts).toEqual({
      sleep: { max: 7 },
      hr: { max: 190 }
    })
  })
  it('keeps the confirmed fields of a workout chart when a later field fails', async () => {
    const store = useUserStore()
    store.user = { dashboardSettings: { workoutCharts: { load: { smooth: true } } } } as any
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockResolvedValueOnce({}).mockRejectedValue(new Error('offline'))
    )
    await store.updateDashboardSettings({ workoutCharts: { load: { showLabels: true } } })
    await expect(
      store.updateDashboardSettings({ workoutCharts: { load: { showPoints: true } } })
    ).rejects.toThrow('offline')
    expect(store.user?.dashboardSettings.workoutCharts).toEqual({
      load: { smooth: true, showLabels: true }
    })
  })
  it('takes back only the failed field of a workout chart after another one saves', async () => {
    const store = useUserStore()
    store.user = { dashboardSettings: { workoutCharts: { load: { smooth: true } } } } as any
    const first = Promise.withResolvers<unknown>()
    vi.stubGlobal('$fetch', vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue({}))
    const save = store.updateDashboardSettings({ workoutCharts: { load: { smooth: false } } })
    await store.updateDashboardSettings({ workoutCharts: { load: { yMin: 5 } } })
    first.reject(new Error('offline'))
    await expect(save).rejects.toThrow('offline')
    expect(store.user?.dashboardSettings.workoutCharts).toEqual({ load: { smooth: true, yMin: 5 } })
  })
  it.each(['map', 'chart'])(
    'restores the confirmed %s value after both overlapping saves fail',
    async (kind) => {
      const store = useUserStore()
      const patch = (x: number) =>
        kind === 'map' ? { mapLayoutMode: x } : { fitnessCharts: { sleep: { max: x } } }
      store.user = { dashboardSettings: patch(1) } as any
      const a = Promise.withResolvers<unknown>(),
        b = Promise.withResolvers<unknown>()
      vi.stubGlobal('$fetch', vi.fn().mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise))
      const first = store.updateDashboardSettings(patch(2))
      const second = store.updateDashboardSettings(patch(3))
      a.reject(new Error('offline'))
      await expect(first).rejects.toThrow()
      expect(store.user?.dashboardSettings).toEqual(patch(3))
      b.reject(new Error('offline'))
      await expect(second).rejects.toThrow()
      expect(store.user?.dashboardSettings).toEqual(patch(1))
    }
  )
  it('keeps the second save even if it has the same value as the first failed request', async () => {
    const store = useUserStore()
    store.user = { dashboardSettings: { mode: 1 } } as any
    const a = Promise.withResolvers<unknown>()
    vi.stubGlobal('$fetch', vi.fn().mockReturnValueOnce(a.promise).mockResolvedValue({}))
    const first = store.updateDashboardSettings({ mode: 2 })
    await store.updateDashboardSettings({ mode: 2 })
    a.reject(new Error('offline'))
    await expect(first).rejects.toThrow()
    expect(store.user?.dashboardSettings.mode).toBe(2)
  })
  it.each([true, false])(
    'keeps the first confirmed value when the second save fails, first settles first %s',
    async (firstSettlesFirst) => {
      const store = useUserStore()
      store.user = { dashboardSettings: { mode: 1 } } as any
      const a = Promise.withResolvers<unknown>(),
        b = Promise.withResolvers<unknown>()
      vi.stubGlobal('$fetch', vi.fn().mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise))
      const first = store.updateDashboardSettings({ mode: 2 })
      const second = store.updateDashboardSettings({ mode: 3 })
      if (firstSettlesFirst) {
        a.resolve({})
        await first
        expect(store.user?.dashboardSettings.mode).toBe(3)
      }
      b.reject(new Error('offline'))
      await expect(second).rejects.toThrow()
      if (!firstSettlesFirst) {
        a.resolve({})
        await first
      }
      expect(store.user?.dashboardSettings.mode).toBe(2)
    }
  )
  it.each(['TrackRide', 'EMountainBikeRide', 'EBikeRide'])(
    'uses FTP from a %s profile for cycling',
    (type) => {
      const store = useUserStore()
      store.profile = { sportSettings: [{ types: [type], ftp: 236 }] }
      expect(store.rideFtp).toBe(236)
    }
  )

  it('uses the first cycling FTP in profile order for the ride group', () => {
    const store = useUserStore()
    store.profile = {
      sportSettings: [
        { types: ['VirtualRide'], ftp: 240 },
        { types: ['Ride'], ftp: 260 }
      ]
    }
    expect(store.rideFtp).toBe(240)
  })

  it('uses the running FTP for the family even when a trail profile comes first', () => {
    const store = useUserStore()
    store.profile = {
      sportSettings: [
        { types: ['TrailRun'], ftp: 220 },
        { types: ['Run'], ftp: 250 }
      ]
    }
    expect(store.runFtp).toBe(250)
  })

  it('initializes with default empty state', () => {
    const store = useUserStore()
    expect(store.user).toBeNull()
    expect(store.profile).toBeNull()
    expect(store.dataSyncStatus).toBeNull()
    expect(store.userLoading).toBe(false)
  })

  it('fetches user data successfully via fetchUser()', async () => {
    const mockUserData = {
      id: 'user-123',
      email: 'runner@example.com',
      name: 'Jane Runner',
      subscriptionTier: 'PRO',
      subscriptionStatus: 'ACTIVE'
    }

    vi.stubGlobal('$fetch', vi.fn().mockResolvedValue(mockUserData))

    const store = useUserStore()
    await store.fetchUser()

    expect(store.user).toEqual(mockUserData)
    expect(store.userLoading).toBe(false)
  })

  it.each([
    { tier: 'FREE', status: 'NONE', active: true, days: 3 },
    { tier: 'PRO', status: 'ACTIVE', active: false, days: 0 },
    { tier: 'PRO', status: 'CONTRIBUTOR', active: false, days: 0 }
  ])(
    'shows the trial of a $tier/$status user only without a plan (CW-750)',
    async ({ tier, status, active, days }) => {
      const user = {
        subscriptionTier: tier,
        subscriptionStatus: status,
        subscriptionPeriodEnd: null,
        trialEndsAt: new Date(Date.now() + 2.5 * 86_400_000).toISOString()
      }
      vi.stubGlobal('$fetch', vi.fn().mockResolvedValue(user))

      const store = useUserStore()
      await store.fetchUser()

      expect(store.isTrialActive).toBe(active)
      expect(store.trialDaysRemaining).toBe(days)
    }
  )

  it('updates the dashboard countdown and retires the trial banner in an open tab', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-31T23:59:00Z'))
    const store = useUserStore()
    try {
      store.user = {
        subscriptionTier: 'FREE',
        subscriptionStatus: 'NONE',
        subscriptionPeriodEnd: null,
        trialEndsAt: new Date('2027-01-02T00:00:00Z')
      } as any
      expect(store.losesAccessAfterTrial).toBe(true)
      expect(store.trialDaysRemaining).toBe(2)

      vi.advanceTimersByTime(60_000)
      expect(store.trialDaysRemaining).toBe(1)

      vi.advanceTimersByTime(86_400_000)
      expect(store.trialDaysRemaining).toBe(0)
      expect(store.losesAccessAfterTrial).toBe(false)
    } finally {
      store.$dispose()
      vi.useRealTimers()
    }
  })

  it.each([
    { grant: null, loses: true },
    { grant: { tier: 'SUPPORTER', days: 30 }, loses: false },
    { grant: { tier: 'PRO', days: 1 }, loses: true }
  ])('says that access ends with the trial, given the grant $grant: $loses', ({ grant, loses }) => {
    const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString()
    const store = useUserStore()
    store.user = {
      subscriptionTier: 'FREE',
      subscriptionStatus: 'NONE',
      subscriptionPeriodEnd: null,
      trialEndsAt: inDays(2),
      activePromotionalGrant: grant && { tier: grant.tier, endsAt: inDays(grant.days) }
    } as any
    expect(store.isTrialActive).toBe(true)
    expect(store.losesAccessAfterTrial).toBe(loses)
  })

  it('stops showing a profile as generating when the run fails (CW-606)', async () => {
    const store = useUserStore()
    store.generating = true

    await taskFailed.get('generate-athlete-profile')!({ id: 'run-1' })

    expect(store.generating).toBe(false)
  })

  it('handles fetchUser failure gracefully', async () => {
    vi.stubGlobal('$fetch', vi.fn().mockRejectedValue(new Error('Network error')))

    const store = useUserStore()
    await store.fetchUser()

    expect(store.user).toBeNull()
    expect(store.userLoading).toBe(false)
  })

  it('returns the cached profile without refetching when not forced', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue({ profile: { id: 'cached' }, dataSyncStatus: null, missingFields: [] })
    vi.stubGlobal('$fetch', fetchMock)

    const store = useUserStore()
    await store.fetchProfile()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    fetchMock.mockClear()
    await store.fetchProfile()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(store.profile).toEqual({ id: 'cached' })
  })

  it('refetches the profile when force=true even with a populated cache (CW-852)', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        profile: { id: 'stale' },
        dataSyncStatus: { latestWellnessDate: '2026-11-01' },
        missingFields: ['weight', 'height']
      })
      .mockResolvedValueOnce({
        profile: { id: 'fresh' },
        dataSyncStatus: { latestWellnessDate: '2026-11-11' },
        missingFields: ['height']
      })
    vi.stubGlobal('$fetch', fetchMock)

    const store = useUserStore()
    await store.fetchProfile()
    expect(store.profile).toEqual({ id: 'stale' })
    expect(store.dataSyncStatus).toEqual({ latestWellnessDate: '2026-11-01' })
    expect(store.missingFields).toEqual(['weight', 'height'])

    await store.fetchProfile(true)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(store.profile).toEqual({ id: 'fresh' })
    expect(store.dataSyncStatus).toEqual({ latestWellnessDate: '2026-11-11' })
    expect(store.missingFields).toEqual(['height'])
  })

  it.each([
    [500, { id: 'shown' }],
    [401, null]
  ])(
    'keeps the shown profile when a refresh fails with %s, unless signed out',
    async (statusCode, expected) => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      vi.stubGlobal('$fetch', vi.fn().mockRejectedValue({ statusCode }))
      const store = useUserStore()
      store.profile = { id: 'shown' }

      await store.fetchProfile(true)

      expect(store.profile).toEqual(expected)
      expect(store.loading).toBe(false)
    }
  )
})
