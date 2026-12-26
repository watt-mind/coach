import { expect, it, vi } from 'vitest'
import { dashboardRender, canReuseDashboard } from '../../../../app/utils/dashboard-render'

it('requires a recent render of the same account, athlete and local day', () => {
  vi.useFakeTimers()
  try {
    vi.setSystemTime(new Date('2026-07-31T09:59:58Z'))
    const render = dashboardRender('coach', 'athlete', 'Pacific/Kiritimati')!
    expect(render.day).toBe('2026-07-31')
    expect(canReuseDashboard(render, { ...render, renderedAt: render.renderedAt + 1000 })).toBe(
      true
    )
    expect(canReuseDashboard(render, { ...render, accountId: 'other' })).toBe(false)
    expect(canReuseDashboard(render, { ...render, athleteId: 'other' })).toBe(false)
    expect(canReuseDashboard(render, { ...render, renderedAt: render.renderedAt - 1000 })).toBe(
      false
    )
    expect(canReuseDashboard(render, { ...render, renderedAt: render.renderedAt + 6000 })).toBe(
      false
    )
    expect(canReuseDashboard(null, render)).toBe(false)
    expect(canReuseDashboard(render, null)).toBe(false)
    vi.advanceTimersByTime(2000)
    expect(
      canReuseDashboard(render, dashboardRender('coach', 'athlete', 'Pacific/Kiritimati'))
    ).toBe(false)
  } finally {
    vi.useRealTimers()
  }
})
