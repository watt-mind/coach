import { afterEach, expect, it, vi } from 'vitest'
import { dashboardRender, canReuseDashboard } from '../../../../app/utils/dashboard-render'

function navigation(age: number, type = 'navigate') {
  vi.stubGlobal('performance', {
    now: () => 100 + age,
    getEntriesByType: () => [{ responseStart: 100, type }]
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('requires a recent render of the same account, athlete and local day', () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-07-31T09:59:58Z'))
  navigation(1000)
  const render = dashboardRender('coach', 'athlete', 'Pacific/Kiritimati')!
  expect(render.day).toBe('2026-07-31')
  expect(canReuseDashboard(render, { ...render, renderedAt: render.renderedAt + 1000 })).toBe(true)
  expect(canReuseDashboard(render, { ...render, accountId: 'other' })).toBe(false)
  expect(canReuseDashboard(render, { ...render, athleteId: 'other' })).toBe(false)
  expect(canReuseDashboard(null, render)).toBe(false)
  expect(canReuseDashboard(render, null)).toBe(false)
  vi.advanceTimersByTime(2000)
  expect(canReuseDashboard(render, dashboardRender('coach', 'athlete', 'Pacific/Kiritimati'))).toBe(
    false
  )
})

it('measures age since response start even when server and device clocks disagree', () => {
  const render = dashboardRender('a', 'a', 'UTC')!
  navigation(12000)
  for (const skew of [-120000, 120000]) {
    expect(canReuseDashboard(render, { ...render, renderedAt: render.renderedAt + skew })).toBe(
      true
    )
  }
  navigation(-1000)
  expect(canReuseDashboard(render, render)).toBe(false)
  navigation(60000)
  expect(canReuseDashboard(render, render)).toBe(false)
  navigation(50, 'back_forward')
  expect(canReuseDashboard(render, render)).toBe(false)
})
