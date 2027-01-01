<script setup lang="ts">
  import { useTranslate, useTolgee } from '@tolgee/vue'
  import { useMediaQuery } from '@vueuse/core'
  import { useAppLogout } from '#imports'
  import { getAppNavigation, navPageLocation } from '~/utils/app-navigation'
  import { useCoachingRole } from '~/components/navigation/useCoachingRole'

  const { t } = useTranslate('common')
  const tolgee = useTolgee()
  const isTReady = ref(false)

  // Robust ready check
  watch(
    () => t.value,
    (val) => {
      if (typeof val === 'function') {
        isTReady.value = true
      }
    },
    { immediate: true }
  )

  provide('isTReady', isTReady)

  const config = useRuntimeConfig()
  const { data } = useAuth()
  const { logout } = useAppLogout()
  const user = computed(() => data.value?.user)
  const toast = useToast()
  const stoppingImpersonation = ref(false)

  // Background Task Monitor State
  const { isOpen: showTriggerMonitor } = useTriggerMonitor()
  const hasTriggerMonitorOpened = useOpenedOnce(showTriggerMonitor)

  const sidebarVersionDisplay = computed(() => {
    return `v${config.public.version}+${config.public.buildCodename}`
  })

  const userStore = useUserStore()
  if (user.value) void usePageCredits()
  const { formatDate, formatDateUTC, getUserLocalDate } = useFormat()
  const nutritionEnabled = computed(
    () =>
      userStore.profile?.nutritionTrackingEnabled !== false &&
      userStore.user?.nutritionTrackingEnabled !== false
  )

  const { trackNavClick } = useAnalytics()

  // CW-103: only coaches get the Coaching section; everybody else finds coaching in the account menu.
  const { isCoachForAnyone, isPureAthlete } = useCoachingRole()

  // Ensure user data (including subscription) is loaded
  await callOnce(async () => {
    if (data.value?.user) {
      await Promise.all([userStore.fetchUser(), userStore.fetchProfile()])
    }
  })
  if (import.meta.server && user.value) useServerReads().restart()

  onMounted(() => {
    if (!userStore.user) {
      userStore.fetchUser()
    }
    if (!userStore.profile) {
      userStore.fetchProfile()
    }
  })

  const impersonationMeta = useCookie<{
    adminId: string
    adminEmail: string
    impersonatedUserId: string
    impersonatedUserEmail: string
  }>('auth.impersonation_meta')

  const impersonatedEmail = computed(() => impersonationMeta.value?.impersonatedUserEmail)

  async function stopImpersonation() {
    stoppingImpersonation.value = true
    try {
      await ($fetch as any)('/api/admin/stop-impersonation', { method: 'POST' })
      // An athlete chosen while impersonating a coach must not stay chosen for the admin.
      useCoachingStore().clearActingAs()
      toast.add({
        title: t.value('impersonation_toast_stopped_title'),
        description: t.value('impersonation_toast_stopped_description'),
        color: 'success'
      })
      // The impersonated user's in-memory data must not survive: clear it and load a new
      // document, like ImpersonationBanner does.
      resetClientState()
      window.location.href = '/admin/users'
    } catch (error) {
      console.error('Failed to stop impersonation:', error)
      toast.add({
        title: t.value('impersonation_toast_error_title'),
        description: t.value('impersonation_toast_error_description'),
        color: 'error'
      })
    } finally {
      stoppingImpersonation.value = false
    }
  }

  const route = useRoute()

  const QUICK_CAPTURE_PAGES = [
    '/dashboard',
    '/activities',
    '/nutrition',
    '/performance',
    '/fitness',
    '/plan'
  ]
  const isDesktopXl = useMediaQuery('(min-width: 1280px)')
  const showQuickCapture = computed(() => {
    const path = route.path
    return (
      isDesktopXl.value &&
      path !== '/chat' &&
      QUICK_CAPTURE_PAGES.some((p) => path === p || path.startsWith(p + '/'))
    )
  })
  // Stays afterwards with its conversation; it hides itself on other pages.
  const hasQuickCaptureShown = useOpenedOnce(showQuickCapture)

  const open = ref(false)

  // A conversation and a running workout use the bottom of the screen themselves.
  const hasBottomNav = computed(
    () => !/^\/chat/.test(route.path) && !/\/(run|live)$/.test(route.path)
  )

  function navLabel(key: string, fallback: string) {
    if (typeof t.value !== 'function') return fallback
    const translated = t.value(key)
    return !translated || translated === key ? fallback : translated
  }

  const navSections = computed(() =>
    getAppNavigation(
      { nutritionEnabled: nutritionEnabled.value, isCoach: isCoachForAnyone.value },
      route.path
    )
  )

  // Without a Coaching section, coaching stays reachable from the account menu.
  const coachingLink = computed(() => {
    if (navSections.value.some((section) => section.id === 'coaching')) return null
    return isPureAthlete.value
      ? { label: navLabel('navigation_my_coaches', 'My Coaches'), to: '/coaching/team' }
      : { label: navLabel('navigation_coaching', 'Coaching'), to: '/coaching' }
  })

  /** Pages of the account menu, so that the search finds them too. */
  const accountPages = computed(() => [
    ...(coachingLink.value ? [{ ...coachingLink.value, icon: 'i-ph-users-bold' }] : []),
    {
      label: navLabel('navigation_help_center', 'Help Center'),
      icon: 'i-ph-lifebuoy-bold',
      to: '/help-center'
    },
    ...((user.value as any)?.isAdmin
      ? [
          {
            label: navLabel('navigation_admin', 'Admin'),
            icon: 'i-ph-shield-check-bold',
            to: '/admin'
          }
        ]
      : [])
  ])

  function onNavigate(path: string, label: string) {
    trackNavClick(path, label)
    open.value = false
  }

  // Command Palette Groups
  const groups = computed(() => {
    const ready = isTReady.value && typeof t.value === 'function'
    const lang = tolgee.value.getLanguage()
    const searchGroups: any[] = []

    // 1. Nutrition Group
    const localToday = getUserLocalDate()
    const formatDateKey = (d: Date) => d.toISOString().split('T')[0]

    const todayStr = formatDateKey(localToday)
    const yesterdayStr = formatDateKey(new Date(localToday.getTime() - 86400000))
    const tomorrowStr = formatDateKey(new Date(localToday.getTime() + 86400000))

    if (nutritionEnabled.value) {
      searchGroups.push({
        id: 'nutrition',
        label: navLabel('navigation_nutrition', 'Nutrition'),
        items: [
          {
            id: 'nutrition-today',
            label: navLabel('navigation_search_nutrition_today', 'Today'),
            icon: 'i-ph-fork-knife-bold',
            to: `/nutrition/${todayStr}`,
            onSelect: () => (open.value = false)
          },
          {
            id: 'nutrition-tomorrow',
            label: navLabel('navigation_search_nutrition_tomorrow', 'Tomorrow'),
            icon: 'i-ph-fork-knife-bold',
            to: `/nutrition/${tomorrowStr}`,
            onSelect: () => (open.value = false)
          },
          {
            id: 'nutrition-yesterday',
            label: navLabel('navigation_search_nutrition_yesterday', 'Yesterday'),
            icon: 'i-ph-fork-knife-bold',
            to: `/nutrition/${yesterdayStr}`,
            onSelect: () => (open.value = false)
          }
        ]
      })
    }

    // 2. Upcoming Workouts (Filter out rest days)
    if (upcomingWorkouts.value?.workouts?.length) {
      const activeWorkouts = upcomingWorkouts.value.workouts
        .filter((w: any) => {
          const title = w.title?.toLowerCase() || ''
          return w.type !== 'REST' && !title.includes('rest day')
        })
        .slice(0, 3)

      if (activeWorkouts.length > 0) {
        searchGroups.push({
          id: 'upcoming-workouts',
          label: navLabel('navigation_search_upcoming_workouts', 'Upcoming Workouts'),
          items: activeWorkouts.map((w: any) => ({
            id: `planned-workout-${w.id}`,
            label: w.title,
            description: formatDateUTC(w.date, 'PPPP'),
            icon: 'i-ph-calendar-plus-bold',
            to: `/workouts/planned/${w.id}`,
            onSelect: () => (open.value = false)
          }))
        })
      }
    }

    // 3. Recent Workouts
    if (recentWorkouts.value?.length) {
      searchGroups.push({
        id: 'recent-workouts',
        label: navLabel('navigation_search_recent_workouts', 'Recent Workouts'),
        items: (recentWorkouts.value as any[]).map((w: any) => ({
          id: `recent-workout-${w.id}`,
          label: w.title,
          description: formatDate(w.date, 'PPPP'),
          icon: 'i-ph-clock-counter-clockwise-bold',
          to: `/workouts/${w.id}`,
          onSelect: () => (open.value = false)
        }))
      })
    }

    // 4. Morning Routine Group
    searchGroups.push({
      id: 'morning-routine',
      label: navLabel('navigation_search_morning_routine', 'Morning Routine'),
      items: [
        {
          id: 'morning-checkin',
          label: navLabel('navigation_morning_checkin', 'Morning Check-in'),
          icon: 'i-ph-sun-horizon-bold',
          to: {
            path: '/dashboard',
            query: { focus: 'checkin' }
          },
          onSelect: () => (open.value = false)
        },
        {
          id: 'todays-wellness',
          label: navLabel('navigation_todays_wellness', "Today's Wellness"),
          icon: 'i-ph-heartbeat-bold',
          to: {
            path: '/dashboard',
            query: { focus: 'wellness' }
          },
          onSelect: () => (open.value = false)
        }
      ]
    })

    // 5. Navigation Group
    searchGroups.push({
      id: 'links',
      label: navLabel('navigation_search_go_to', 'Go to'),
      items: [
        ...navSections.value.flatMap((section) =>
          section.pages.map((page) => ({
            id: `nav-${page.labelKey}-${section.id}`,
            label: navLabel(page.labelKey, page.label),
            suffix:
              section.pages.length > 1 ? navLabel(section.labelKey, section.label) : undefined,
            icon: page.icon,
            to: navPageLocation(page),
            onSelect: () => (open.value = false)
          }))
        ),
        ...accountPages.value.map((page) => ({
          id: `nav-${page.to}`,
          label: page.label,
          icon: page.icon,
          to: page.to,
          onSelect: () => (open.value = false)
        }))
      ]
    })

    // 6. Settings Group (Deep Links)
    const settingsItems = [
      {
        label: navLabel('navigation_settings_profile_basic', 'Profile: Basic Settings'),
        icon: 'i-ph-user-circle-bold',
        to: '/profile/settings?tab=basic',
        onSelect: () => (open.value = false)
      },
      {
        label: navLabel('navigation_settings_profile_sport', 'Profile: Sport Settings'),
        icon: 'i-ph-trophy-bold',
        to: '/profile/settings?tab=sports',
        onSelect: () => (open.value = false)
      },
      {
        label: ready
          ? t.value('navigation_settings_profile_availability')
          : 'Profile: Availability',
        icon: 'i-ph-clock-countdown-bold',
        to: '/profile/settings?tab=availability',
        onSelect: () => (open.value = false)
      },
      ...(nutritionEnabled.value
        ? [
            {
              label: ready
                ? t.value('navigation_settings_profile_nutrition')
                : 'Profile: Nutrition',
              icon: 'i-ph-fire-bold',
              to: '/profile/settings?tab=nutrition',
              onSelect: () => (open.value = false)
            }
          ]
        : []),
      {
        label: navLabel('navigation_settings_athlete_profile', 'Athlete Profile'),
        icon: 'i-ph-user-bold',
        to: '/profile/athlete',
        onSelect: () => (open.value = false)
      },
      ...(nutritionEnabled.value
        ? [
            {
              label: navLabel('navigation_search_nutrition_history', 'Nutrition: History'),
              icon: 'i-ph-clock-counter-clockwise-bold',
              to: '/nutrition/history',
              onSelect: () => (open.value = false)
            }
          ]
        : []),
      {
        label: navLabel('navigation_settings_ai_coach_settings', 'AI Coach Settings'),
        icon: 'i-ph-sparkle-bold',
        to: '/settings/ai',
        onSelect: () => (open.value = false)
      },
      {
        label: ready
          ? t.value('navigation_settings_apps_connected')
          : 'Connected Apps (Strava, Garmin, Oura...)',
        icon: 'i-ph-squares-four-bold',
        to: '/settings/apps',
        onSelect: () => (open.value = false)
      },
      {
        label: navLabel('navigation_settings_developer_settings', 'Developer Settings'),
        icon: 'i-ph-code-bold',
        to: '/settings/developer',
        onSelect: () => (open.value = false)
      },
      {
        label: navLabel('navigation_settings_release_notes', 'Release Notes'),
        icon: 'i-ph-clipboard-text-bold',
        to: '/settings/release-notes',
        onSelect: () => (open.value = false)
      },
      {
        label: navLabel('navigation_settings_changelog', 'Changelog'),
        icon: 'i-ph-clock-counter-clockwise-bold',
        to: '/changelog',
        onSelect: () => (open.value = false)
      },
      {
        label: navLabel('navigation_settings_privacy_policy', 'Privacy Policy'),
        icon: 'i-ph-shield-bold',
        to: '/privacy',
        onSelect: () => (open.value = false)
      }
    ]

    if (config.public.stripePublishableKey) {
      settingsItems.push({
        label: navLabel('navigation_settings_billing', 'Billing'),
        icon: 'i-ph-credit-card-bold',
        to: '/settings/billing',
        onSelect: () => (open.value = false)
      })
    }

    searchGroups.push({
      id: 'settings',
      label: navLabel('navigation_settings_title', 'Settings'),
      items: settingsItems
    })

    // 7. Admin Group (Only for Admins)
    if ((user.value as any)?.isAdmin) {
      searchGroups.push({
        id: 'admin',
        label: navLabel('navigation_admin', 'Admin'),
        items: [
          {
            label: navLabel('navigation_admin_nav_users', 'Users Management'),
            icon: 'i-ph-users-bold',
            to: '/admin/users',
            onSelect: () => (open.value = false)
          },
          {
            label: navLabel('navigation_admin_nav_subscriptions', 'Subscriptions'),
            icon: 'i-ph-wallet-bold',
            to: '/admin/subscriptions',
            onSelect: () => (open.value = false)
          },
          {
            label: navLabel('navigation_admin_nav_system_messages', 'System Messages'),
            icon: 'i-ph-megaphone-bold',
            to: '/admin/system-messages',
            onSelect: () => (open.value = false)
          },
          {
            label: navLabel('navigation_admin_nav_tickets', 'Tickets'),
            icon: 'i-ph-bug-bold',
            to: '/admin/issues',
            onSelect: () => (open.value = false)
          }
        ]
      })

      searchGroups.push({
        id: 'admin-stats',
        label: ready
          ? `${t.value('navigation_admin')}: ${t.value('navigation_admin_nav_statistics')}`
          : 'Admin: Statistics',
        items: [
          {
            label: navLabel('navigation_admin_nav_llm_overview', 'Overview Stats'),
            icon: 'i-ph-chart-bar-bold',
            to: '/admin/stats',
            onSelect: () => (open.value = false)
          },
          {
            label: ready
              ? t.value('navigation_admin_nav_stats_llm_performance')
              : 'LLM Performance & Costs',
            icon: 'i-ph-brain-bold',
            to: '/admin/stats/llm',
            onSelect: () => (open.value = false)
          },
          {
            label: navLabel('navigation_admin_nav_stats_user_analytics', 'User Analytics'),
            icon: 'i-ph-trend-up-bold',
            to: '/admin/stats/users',
            onSelect: () => (open.value = false)
          },
          {
            label: ready
              ? t.value('navigation_admin_nav_stats_developers')
              : 'Developer & API Stats',
            icon: 'i-ph-code-bold',
            to: '/admin/stats/developers',
            onSelect: () => (open.value = false)
          },
          {
            label: ready
              ? t.value('navigation_admin_nav_stats_webhook_performance')
              : 'Webhook Performance',
            icon: 'i-ph-webhooks-logo-bold',
            to: '/admin/stats/webhooks',
            onSelect: () => (open.value = false)
          },
          {
            label: ready
              ? t.value('navigation_admin_nav_stats_workout_sync')
              : 'Workout & Sync Stats',
            icon: 'i-ph-pulse-bold',
            to: '/admin/stats/workouts',
            onSelect: () => (open.value = false)
          }
        ]
      })

      searchGroups.push({
        id: 'admin-monitoring',
        label: ready
          ? `${t.value('navigation_admin')}: ${t.value('navigation_admin_nav_monitoring_title')}`
          : 'Admin: Monitoring',
        items: [
          {
            label: ready
              ? t.value('navigation_admin_nav_monitoring_ai_logs_live')
              : 'AI Logs (Live)',
            icon: 'i-ph-terminal-bold',
            to: '/admin/ai/logs',
            onSelect: () => (open.value = false)
          },
          {
            label: ready
              ? t.value('navigation_admin_nav_monitoring_audit_security_logs')
              : 'Audit & Security Logs',
            icon: 'i-ph-scroll-bold',
            to: '/admin/audit-logs',
            onSelect: () => (open.value = false)
          },
          {
            label: ready
              ? t.value('navigation_admin_nav_monitoring_failed_requests')
              : 'Failed Requests',
            icon: 'i-ph-warning-bold',
            to: '/admin/ai/failed-requests',
            onSelect: () => (open.value = false)
          },
          {
            label: ready
              ? t.value('navigation_admin_nav_monitoring_trigger_queues')
              : 'Trigger.dev Queues',
            icon: 'i-ph-stack-bold',
            to: '/admin/queues',
            onSelect: () => (open.value = false)
          },
          {
            label: ready
              ? t.value('navigation_admin_nav_monitoring_native_webhooks')
              : 'Native Webhooks',
            icon: 'i-ph-webhooks-logo-bold',
            to: '/admin/webhooks',
            onSelect: () => (open.value = false)
          },
          {
            label: ready
              ? t.value('navigation_admin_nav_llm_global_settings')
              : 'Global LLM Settings',
            icon: 'i-ph-sliders-horizontal-bold',
            to: '/admin/llm/settings',
            onSelect: () => (open.value = false)
          }
        ]
      })

      searchGroups.push({
        id: 'admin-debug',
        label: ready
          ? `${t.value('navigation_admin')}: ${t.value('navigation_admin_nav_debug_title')}`
          : 'Admin: Debug Tools',
        items: [
          {
            label: ready
              ? t.value('navigation_admin_nav_debug_trigger_config')
              : 'Trigger.dev Config',
            icon: 'i-ph-lightning-bold',
            to: '/admin/debug/trigger',
            onSelect: () => (open.value = false)
          },
          {
            label: ready
              ? t.value('navigation_admin_nav_debug_env_vars_config')
              : 'Env Vars & Config',
            icon: 'i-ph-file-code-bold',
            to: '/admin/debug/env',
            onSelect: () => (open.value = false)
          },
          {
            label: ready
              ? t.value('navigation_admin_nav_debug_database_explorer')
              : 'Database Explorer',
            icon: 'i-ph-database-bold',
            to: '/admin/debug/database',
            onSelect: () => (open.value = false)
          },
          {
            label: navLabel('navigation_admin_nav_debug_ping', 'Network Ping Tool'),
            icon: 'i-ph-broadcast-bold',
            to: '/admin/debug/ping',
            onSelect: () => (open.value = false)
          }
        ]
      })
    }

    return searchGroups
  })

  // Loaded when the search opens, so that pages don't wait for it
  const { data: recentWorkouts, execute: loadRecentWorkouts } = useLazyFetch<
    any,
    Error,
    string & {}
  >('/api/workouts', {
    query: { limit: 3 },
    key: 'recent-workouts-search',
    immediate: false,
    server: false
  })

  const { data: upcomingWorkouts, execute: loadUpcomingWorkouts } = useLazyFetch<
    any,
    Error,
    string & {}
  >('/api/workouts/planned/upcoming', {
    key: 'upcoming-workouts-search',
    immediate: false,
    server: false
  })

  function onSearchOpenChange(isOpen: boolean) {
    if (!isOpen) return
    void loadRecentWorkouts()
    void loadUpcomingWorkouts()
  }
</script>

<template>
  <UDashboardGroup
    unit="rem"
    class="print:static print:inset-auto print:block print:overflow-visible print:pb-0"
    :class="hasBottomNav && 'max-lg:pb-[calc(3.5rem+env(safe-area-inset-bottom,0px))]'"
  >
    <LayoutSkipLink />
    <UDashboardSidebar
      id="default"
      :key="tolgee.getLanguage()"
      v-model:open="open"
      collapsible
      resizable
      class="border-r border-default print:hidden"
      :ui="{ footer: 'border-t border-default', body: 'flex min-h-0 flex-col' }"
      :title="navLabel('navigation_sidebar_title', 'Navigation')"
      :description="navLabel('navigation_sidebar_description', 'Browse Coach Watts destinations')"
      :menu="{
        title: navLabel('navigation_sidebar_title', 'Navigation'),
        description: navLabel('navigation_sidebar_description', 'Browse Coach Watts destinations')
      }"
    >
      <template #header="{ collapsed }">
        <div role="banner" class="contents">
          <NuxtLink
            prefetch-on="interaction"
            to="/dashboard"
            class="flex min-w-0 items-center"
            :class="collapsed ? 'justify-center' : 'px-2.5'"
          >
            <BrandLettering v-if="!collapsed" on-dark size-class="h-3.5" />
            <img
              v-else
              src="/media/logo.svg"
              alt="Coach Watts"
              width="537"
              height="537"
              loading="eager"
              decoding="async"
              class="size-10 object-contain"
            />
          </NuxtLink>
        </div>
      </template>

      <template #default="{ collapsed }">
        <UDashboardSearchButton
          :collapsed="collapsed"
          :label="navLabel('navigation_search_button', 'Search...')"
          :aria-label="collapsed ? navLabel('navigation_search_title', 'Search') : undefined"
          class="mb-2 shrink-0 bg-transparent ring-default"
        />

        <LayoutSidebarNav
          :sections="navSections"
          :collapsed="collapsed"
          :label="navLabel"
          @navigate="onNavigate"
        />
      </template>

      <template #footer="{ collapsed }">
        <LayoutSidebarAccount
          :user="user"
          :collapsed="collapsed"
          :version="sidebarVersionDisplay"
          :show-billing="Boolean(config.public.stripePublishableKey)"
          :coaching-link="coachingLink"
          :impersonated-email="impersonatedEmail"
          :stopping-impersonation="stoppingImpersonation"
          :label="navLabel"
          @navigate="onNavigate"
          @logout="
            () => {
              void logout('/login')
            }
          "
          @stop-impersonation="
            () => {
              void stopImpersonation()
            }
          "
        />
      </template>
    </UDashboardSidebar>

    <UDashboardSearch
      :key="tolgee.getLanguage()"
      :groups="groups"
      :title="navLabel('navigation_search_title', 'Search')"
      :placeholder="navLabel('navigation_search_placeholder', 'Type a command or search...')"
      :description="
        navLabel('navigation_search_description', 'Search pages, workouts, and shortcuts')
      "
      @update:open="onSearchOpenChange"
    />

    <!-- tabindex: the target of the skip link. -->
    <main id="main-content" tabindex="-1" class="flex min-w-0 flex-1 outline-none print:block">
      <slot />
    </main>

    <LayoutBottomNav
      v-if="hasBottomNav"
      :sections="navSections"
      :label="navLabel"
      @navigate="onNavigate"
    />

    <ClientOnly>
      <LazyAiQuickCapture v-if="hasQuickCaptureShown" />
      <LazyDashboardTriggerMonitor v-if="hasTriggerMonitorOpened" v-model="showTriggerMonitor" />
      <!-- ImpersonationBanner and CoachingBanner are mounted once in app/app.vue (CW-541) -->
    </ClientOnly>
  </UDashboardGroup>
</template>
