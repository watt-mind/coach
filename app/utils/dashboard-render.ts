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

export function canReuseDashboard(render: DashboardRender | null, current: DashboardRender | null) {
  if (!render || !current) return false
  const age = current.renderedAt - render.renderedAt
  return (
    age >= 0 &&
    age <= 5000 &&
    render.accountId === current.accountId &&
    render.athleteId === current.athleteId &&
    render.day === current.day
  )
}
