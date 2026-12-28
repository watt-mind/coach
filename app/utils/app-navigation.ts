export interface AppNavPage {
  /** Translation key in the common namespace. */
  labelKey: string
  label: string
  icon: string
  to: string
  /** Opens a dialog on the dashboard instead of a page of its own. */
  focus?: 'checkin' | 'wellness'
  /** A second link to a page of another section, which is the one marked as open. */
  shortcut?: boolean
  /** Other paths that belong to this page. */
  match?: string[]
}

export interface AppNavSection {
  id: string
  labelKey: string
  label: string
  /** A Phosphor icon in its bold weight, see `activeNavIcon`. */
  icon: string
  pages: AppNavPage[]
}

export interface AppNavOptions {
  nutritionEnabled: boolean
  /** The user coaches somebody, or was asked to. */
  isCoach: boolean
}

/** The filled version of a menu icon, for the section that is open. */
export const activeNavIcon = (icon: string) => icon.replace(/-bold$/, '-fill')

const COACHING_PATHS = ['/coaching', '/analytics']

/** The sections of the main menu. The first page of a section is the one its own link opens. */
export function getAppNavigation(options: AppNavOptions, path = ''): AppNavSection[] {
  const sections: AppNavSection[] = [
    {
      id: 'today',
      labelKey: 'navigation_section_today',
      label: 'Today',
      icon: 'i-ph-house-bold',
      pages: [
        {
          labelKey: 'navigation_dashboard',
          label: 'Dashboard',
          icon: 'i-ph-squares-four-bold',
          to: '/dashboard'
        },
        {
          labelKey: 'navigation_morning_checkin',
          label: 'Morning check-in',
          icon: 'i-ph-sun-horizon-bold',
          to: '/dashboard',
          focus: 'checkin'
        },
        {
          labelKey: 'navigation_todays_wellness',
          label: "Today's wellness",
          icon: 'i-ph-heartbeat-bold',
          to: '/dashboard',
          focus: 'wellness'
        },
        {
          labelKey: 'navigation_recommendations',
          label: 'Recommendations',
          icon: 'i-ph-lightbulb-bold',
          to: '/recommendations'
        }
      ]
    },
    {
      id: 'plan',
      labelKey: 'navigation_plan',
      label: 'Plan',
      icon: 'i-ph-calendar-check-bold',
      pages: [
        {
          labelKey: 'navigation_training_plan',
          label: 'Training plan',
          icon: 'i-ph-calendar-check-bold',
          to: '/plan'
        },
        {
          labelKey: 'navigation_coaching_calendar',
          label: 'Calendar',
          icon: 'i-ph-calendar-dots-bold',
          to: '/activities',
          shortcut: true
        },
        {
          labelKey: 'navigation_goals',
          label: 'Goals',
          icon: 'i-ph-trophy-bold',
          to: '/profile/goals'
        },
        { labelKey: 'navigation_events', label: 'Events', icon: 'i-ph-flag-bold', to: '/events' },
        {
          labelKey: 'navigation_library_workouts',
          label: 'Workout library',
          icon: 'i-ph-books-bold',
          to: '/library/workouts'
        },
        {
          labelKey: 'navigation_library_plans',
          label: 'Plan library',
          icon: 'i-ph-scroll-bold',
          to: '/library/plans'
        },
        {
          labelKey: 'navigation_library_exercises',
          label: 'Exercises',
          icon: 'i-ph-barbell-bold',
          to: '/library/exercises'
        }
      ]
    },
    {
      id: 'activities',
      labelKey: 'navigation_activities',
      label: 'Activities',
      icon: 'i-ph-person-simple-bike-bold',
      pages: [
        {
          labelKey: 'navigation_coaching_calendar',
          label: 'Calendar',
          icon: 'i-ph-calendar-dots-bold',
          to: '/activities',
          match: ['/calendar', '/workouts/planned']
        },
        {
          labelKey: 'navigation_workouts',
          label: 'Workouts',
          icon: 'i-ph-pulse-bold',
          to: '/workouts'
        }
      ]
    },
    {
      id: 'progress',
      labelKey: 'navigation_progress',
      label: 'Progress',
      icon: 'i-ph-chart-line-up-bold',
      pages: [
        {
          labelKey: 'navigation_performance',
          label: 'Performance',
          icon: 'i-ph-trend-up-bold',
          to: '/performance'
        },
        {
          labelKey: 'navigation_wellness',
          label: 'Wellness',
          icon: 'i-ph-heartbeat-bold',
          to: '/fitness',
          match: ['/recovery']
        },
        {
          labelKey: 'navigation_reports',
          label: 'Reports',
          icon: 'i-ph-file-text-bold',
          to: '/reports',
          match: ['/report']
        },
        {
          labelKey: 'navigation_charts',
          label: 'Charts',
          icon: 'i-ph-chart-line-bold',
          to: '/analytics/browse'
        }
      ]
    }
  ]

  if (options.nutritionEnabled) {
    sections.push({
      id: 'nutrition',
      labelKey: 'navigation_nutrition',
      label: 'Nutrition',
      icon: 'i-ph-fork-knife-bold',
      pages: [
        {
          labelKey: 'navigation_nutrition',
          label: 'Nutrition',
          icon: 'i-ph-fork-knife-bold',
          to: '/nutrition'
        }
      ]
    })
  }

  sections.push({
    id: 'chat',
    labelKey: 'navigation_chat',
    label: 'AI chat',
    icon: 'i-ph-chat-circle-dots-bold',
    pages: [
      {
        labelKey: 'navigation_chat',
        label: 'AI chat',
        icon: 'i-ph-chat-circle-dots-bold',
        to: '/chat'
      }
    ]
  })

  // Somebody who opened a coaching page keeps the section, also before they coach anyone.
  const onCoachingPage =
    COACHING_PATHS.some((prefix) => isUnderPath(path, prefix)) &&
    !isUnderPath(path, '/analytics/browse')
  if (options.isCoach || onCoachingPage) {
    sections.push({
      id: 'coaching',
      labelKey: 'navigation_coaching',
      label: 'Coaching',
      icon: 'i-ph-users-three-bold',
      pages: [
        {
          labelKey: 'navigation_coaching_overview',
          label: 'Overview',
          icon: 'i-ph-squares-four-bold',
          to: '/coaching'
        },
        {
          labelKey: 'navigation_coaching_calendar',
          label: 'Calendar',
          icon: 'i-ph-calendar-dots-bold',
          to: '/coaching/calendar'
        },
        {
          labelKey: 'navigation_coaching_athletes',
          label: 'Athletes',
          icon: 'i-ph-users-three-bold',
          to: '/coaching/athletes'
        },
        {
          labelKey: 'navigation_analytics',
          label: 'Analytics',
          icon: 'i-ph-chart-bar-bold',
          to: '/analytics'
        },
        {
          labelKey: 'navigation_my_coaches',
          label: 'My coaches',
          icon: 'i-ph-buildings-bold',
          to: '/coaching/team',
          match: ['/coaching/teams']
        }
      ]
    })
  }

  return sections
}

function isUnderPath(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`)
}

/** The one page that is open. The most specific path wins, so two entries are never marked. */
export function findActiveNavPage(
  sections: AppNavSection[],
  path: string,
  focus?: unknown
): { section: AppNavSection; page: AppNavPage } | null {
  let best: { section: AppNavSection; page: AppNavPage } | null = null
  let bestLength = 0
  for (const section of sections) {
    for (const page of section.pages) {
      if (page.shortcut || (page.focus && page.focus !== focus)) continue
      for (const prefix of [page.to, ...(page.match ?? [])]) {
        if (!isUnderPath(path, prefix)) continue
        const length = prefix.length + (page.focus ? 1 : 0)
        if (length > bestLength) {
          best = { section, page }
          bestLength = length
        }
      }
    }
  }
  return best
}

export function navPageLocation(page: AppNavPage) {
  return page.focus ? { path: page.to, query: { focus: page.focus } } : page.to
}
