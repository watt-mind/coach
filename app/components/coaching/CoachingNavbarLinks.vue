<script setup lang="ts">
  const props = defineProps<{ title?: string }>()
  const route = useRoute()

  const links = [
    {
      label: 'Overview',
      icon: 'i-lucide-layout-dashboard',
      to: '/coaching',
      exact: true
    },
    {
      label: 'Calendar',
      icon: 'i-lucide-calendar-days',
      to: '/coaching/calendar'
    },
    {
      label: 'Athletes',
      icon: 'i-lucide-users-round',
      to: '/coaching/athletes'
    },
    {
      label: 'Analytics',
      icon: 'i-lucide-bar-chart-3',
      to: '/analytics'
    },
    {
      label: 'My Coaches',
      icon: 'i-lucide-building-2',
      to: '/coaching/team'
    }
  ]

  // Phones have no room for the links, so show where you are instead of an empty bar.
  const currentTitle = computed(() => {
    if (props.title) return props.title
    if (route.path === '/coaching') return 'Coaching'
    if (route.path.startsWith('/coaching/teams')) return 'Team'
    return links.find((link) => link.to !== '/coaching' && route.path.startsWith(link.to))?.label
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
