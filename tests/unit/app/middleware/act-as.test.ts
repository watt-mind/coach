// @vitest-environment nuxt

import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import actAsMiddleware from '~/middleware/act-as.global'

const { navigateToMock, store } = vi.hoisted(() => ({
  navigateToMock: vi.fn((to: string) => to),
  store: { isCoachingMode: false }
}))

mockNuxtImport('navigateTo', () => navigateToMock)
mockNuxtImport('useCoachingStore', () => () => store)

const run = (path: string) => actAsMiddleware({ path } as any, { path: '/' } as any)

describe('act-as global middleware (CW-639)', () => {
  beforeEach(() => {
    navigateToMock.mockClear()
    store.isCoachingMode = true
  })

  it.each(['/admin', '/admin/users/1', '/coaching', '/coaching/teams/1', '/Admin'])(
    'sends %s to the dashboard while acting as an athlete',
    (path) => {
      expect(run(path)).toBe('/dashboard')
    }
  )

  it('sends the pages that connect a provider to the app settings (CW-1250)', () => {
    expect(run('/connect-strava')).toBe('/settings/apps')
    store.isCoachingMode = false
    expect(run('/connect-strava')).toBeUndefined()
  })

  it.each(['/dashboard', '/coach/ada', '/coaching-tips', '/library/plans'])(
    'leaves %s open while acting as an athlete',
    (path) => {
      expect(run(path)).toBeUndefined()
    }
  )

  it('opens admin and coaching pages again after exit', () => {
    store.isCoachingMode = false

    expect(run('/admin')).toBeUndefined()
    expect(run('/coaching/athletes')).toBeUndefined()
  })
})
