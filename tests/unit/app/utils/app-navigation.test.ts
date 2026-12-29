import { describe, expect, it } from 'vitest'
import { findActiveNavPage, getAppNavigation } from '../../../../app/utils/app-navigation'

const athlete = { nutritionEnabled: true, isCoach: false }
const ids = (options = athlete, path = '') =>
  getAppNavigation(options, path).map((section) => section.id)
const active = (path: string, focus?: string) => {
  const found = findActiveNavPage(getAppNavigation(athlete, path), path, focus)
  return found && `${found.section.id}/${found.page.labelKey.replace('navigation_', '')}`
}

describe('getAppNavigation', () => {
  it('shows six sections to an athlete', () => {
    expect(ids()).toEqual(['today', 'plan', 'activities', 'progress', 'nutrition', 'chat'])
  })

  it('leads to the calendar from the plan too', () => {
    const plan = getAppNavigation(athlete).find((section) => section.id === 'plan')
    expect(plan?.pages.map((page) => page.to)).toContain('/activities')
  })

  it('leaves nutrition out when tracking is off', () => {
    expect(ids({ nutritionEnabled: false, isCoach: false })).not.toContain('nutrition')
  })

  it('shows coaching to coaches, and to everybody on a coaching page', () => {
    expect(ids({ nutritionEnabled: true, isCoach: true })).toContain('coaching')
    expect(ids(athlete, '/coaching/athletes')).toContain('coaching')
    expect(ids(athlete, '/analytics')).toContain('coaching')
    expect(ids(athlete, '/analytics/browse')).not.toContain('coaching')
  })
})

describe('findActiveNavPage', () => {
  it.each([
    ['/dashboard', undefined, 'today/dashboard'],
    ['/dashboard', 'checkin', 'today/morning_checkin'],
    ['/dashboard', 'wellness', 'today/todays_wellness'],
    ['/recommendations/1', undefined, 'today/recommendations'],
    ['/plan', undefined, 'plan/training_plan'],
    ['/library/plans/1/architect', undefined, 'plan/library_plans'],
    ['/activities', undefined, 'activities/coaching_calendar'],
    ['/workouts/1', undefined, 'activities/workouts'],
    ['/workouts/planned/1', undefined, 'activities/coaching_calendar'],
    ['/recovery', undefined, 'progress/wellness'],
    ['/report/1', undefined, 'progress/reports'],
    ['/analytics/browse', undefined, 'progress/charts'],
    ['/analytics/builder', undefined, 'coaching/analytics'],
    ['/coaching/teams/1', undefined, 'coaching/my_coaches'],
    ['/settings/ai', undefined, null]
  ])('marks one page on %s (%s)', (path, focus, expected) => {
    expect(active(path, focus)).toBe(expected)
  })
})
