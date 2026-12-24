<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const props = defineProps<{ title?: string }>()
  const route = useRoute()
  const { t } = useTranslate('coaching')

  const links = computed(() => [
    {
      label: t.value('nav_overview'),
      icon: 'i-lucide-layout-dashboard',
      to: '/coaching',
      exact: true
    },
    {
      label: t.value('nav_calendar'),
      icon: 'i-lucide-calendar-days',
      to: '/coaching/calendar'
    },
    {
      label: t.value('nav_athletes'),
      icon: 'i-lucide-users-round',
      to: '/coaching/athletes'
    },
    {
      label: t.value('nav_analytics'),
      icon: 'i-lucide-bar-chart-3',
      to: '/analytics'
    },
    {
      label: t.value('team_my_coaches'),
      icon: 'i-lucide-building-2',
      to: '/coaching/team'
    }
  ])

  // Phones have no room for the links, so show where you are instead of an empty bar.
  const currentTitle = computed(() => {
    if (props.title) return props.title
    if (route.path === '/coaching') return t.value('nav_coaching')
    if (route.path.startsWith('/coaching/teams')) return t.value('nav_team')
    return links.value.find((link) => link.to !== '/coaching' && route.path.startsWith(link.to))
      ?.label
  })
</script>

<template>
  <span class="truncate lg:hidden">{{ currentTitle }}</span>
  <UNavigationMenu
    :items="links"
    orientation="horizontal"
    class="hidden lg:flex"
    :ui="{ linkLeadingIcon: 'hidden xl:block' }"
  />
</template>
