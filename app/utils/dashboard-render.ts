import { formatInTimeZone } from 'date-fns-tz'

export interface DashboardRender {
  renderedAt: number
  accountId: string
  athleteId: string
  day: string
}

export function dashboardDay(timezone: string | null | undefined, at = Date.now()) {
  try {
    return formatInTimeZone(at, timezone || 'UTC', 'yyyy-MM-dd')
  } catch {
    return null
  }
}

export function dashboardRender(
  accountId: string | undefined,
  athleteId: string | undefined,
  timezone: string | null | undefined
): DashboardRender | null {
  if (!accountId || !athleteId) return null
  const renderedAt = Date.now()
  const day = dashboardDay(timezone, renderedAt)
  return day ? { renderedAt, accountId, athleteId, day } : null
}

export function matchesDashboard(render: DashboardRender | null, current: DashboardRender | null) {
  return Boolean(
    render &&
    current &&
    render.accountId === current.accountId &&
    render.athleteId === current.athleteId &&
    render.day === current.day
  )
}

export function canReuseDashboard(render: DashboardRender | null, current: DashboardRender | null) {
  if (!matchesDashboard(render, current)) return false
  const navigation = performance.getEntriesByType?.('navigation')[0] as
    PerformanceNavigationTiming | undefined
  if (!navigation?.responseStart || navigation.type === 'back_forward') return false
  const age = performance.now() - navigation.responseStart
  return age >= 0 && age <= 30_000
}
