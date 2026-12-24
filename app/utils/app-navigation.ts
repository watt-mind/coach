export interface AppNavPage {
  /** Translation key in the common namespace. */
  labelKey: string
  label: string
  icon: string
  to: string
  /** Opens a dialog on the dashboard instead of a page of its own. */
  focus?: 'checkin' | 'wellness'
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
          icon: 'i-lucide-layout-dashboard',
          to: '/dashboard'
        },
        {
          labelKey: 'navigation_morning_checkin',
          label: 'Morning Check-in',
          icon: 'i-lucide-sunrise',
          to: '/dashboard',
          focus: 'checkin'
        },
        {
          labelKey: 'navigation_todays_wellness',
          label: "Today's Wellness",
          icon: 'i-lucide-heart-pulse',
          to: '/dashboard',
          focus: 'wellness'
        },
        {
          labelKey: 'navigation_recommendations',
          label: 'Recommendations',
          icon: 'i-lucide-lightbulb',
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
          label: 'Training Plan',
          icon: 'i-lucide-calendar-check',
          to: '/plan',
          match: ['/plans']
        },
        {
          labelKey: 'navigation_goals',
          label: 'Goals',
          icon: 'i-lucide-trophy',
          to: '/profile/goals'
        },
        { labelKey: 'navigation_events', label: 'Events', icon: 'i-lucide-flag', to: '/events' },
        {
          labelKey: 'navigation_library_workouts',
          label: 'Workout Library',
          icon: 'i-lucide-library',
          to: '/library/workouts'
        },
        {
          labelKey: 'navigation_library_plans',
          label: 'Plan Library',
          icon: 'i-lucide-scroll-text',
          to: '/library/plans'
        },
        {
          labelKey: 'navigation_library_exercises',
          label: 'Exercises',
          icon: 'i-lucide-dumbbell',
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
          icon: 'i-lucide-calendar-days',
          to: '/activities',
          match: ['/calendar', '/workouts/planned']
        },
        {
          labelKey: 'navigation_workouts',
          label: 'Workouts',
          icon: 'i-lucide-activity',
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
          icon: 'i-lucide-trending-up',
          to: '/performance'
        },
        {
          labelKey: 'navigation_wellness',
          label: 'Wellness',
          icon: 'i-lucide-heart-pulse',
          to: '/fitness',
          match: ['/recovery']
        },
        {
          labelKey: 'navigation_reports',
          label: 'Reports',
          icon: 'i-lucide-file-text',
          to: '/reports',
          match: ['/report']
        },
        {
          labelKey: 'navigation_charts',
          label: 'Charts',
          icon: 'i-lucide-area-chart',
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
          icon: 'i-lucide-utensils',
          to: '/nutrition'
        }
      ]
    })
  }

  sections.push({
    id: 'chat',
    labelKey: 'navigation_chat',
    label: 'AI Chat',
    icon: 'i-ph-chat-circle-dots-bold',
    pages: [
      {
        labelKey: 'navigation_chat',
        label: 'AI Chat',
        icon: 'i-lucide-message-circle',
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
          icon: 'i-lucide-layout-dashboard',
          to: '/coaching'
        },
        {
          labelKey: 'navigation_coaching_calendar',
          label: 'Calendar',
          icon: 'i-lucide-calendar-days',
          to: '/coaching/calendar'
        },
        {
          labelKey: 'navigation_coaching_athletes',
          label: 'Athletes',
          icon: 'i-lucide-users-round',
          to: '/coaching/athletes'
        },
        {
          labelKey: 'navigation_analytics',
          label: 'Analytics',
          icon: 'i-lucide-bar-chart-3',
          to: '/analytics'
        },
        {
          labelKey: 'navigation_my_coaches',
          label: 'My Coaches',
          icon: 'i-lucide-building-2',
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
      if (page.focus && page.focus !== focus) continue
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
