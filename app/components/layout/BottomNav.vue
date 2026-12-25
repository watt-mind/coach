<script setup lang="ts">
  import {
    activeNavIcon,
    findActiveNavPage,
    navPageLocation,
    type AppNavPage,
    type AppNavSection
  } from '~/utils/app-navigation'

  /** The main sections within reach of the thumb. Everything else stays in the side menu. */
  const TABS = ['today', 'plan', 'activities', 'progress', 'chat']

  const props = defineProps<{
    sections: AppNavSection[]
    label: (key: string, fallback: string) => string
  }>()
  const emit = defineEmits<{ navigate: [path: string, label: string] }>()

  const route = useRoute()

  const tabs = computed(() =>
    TABS.map((id) => props.sections.find((section) => section.id === id)).filter(
      (section): section is AppNavSection => Boolean(section)
    )
  )
  const activeSection = computed(
    () => findActiveNavPage(props.sections, route.path, route.query?.focus)?.section.id
  )

  /** Five labels share the width of a phone, so the long ones have a short form. */
  const SHORT_LABELS: Record<string, [key: string, fallback: string]> = {
    activities: ['navigation_tab_activities', 'Activity'],
    chat: ['navigation_tab_coach', 'Coach']
  }
  const tabLabel = (section: AppNavSection) =>
    props.label(...(SHORT_LABELS[section.id] ?? [section.labelKey, section.label]))

  function onNavigate(page: AppNavPage) {
    emit('navigate', page.to, props.label(page.labelKey, page.label))
  }
</script>

<template>
  <nav
    class="app-tab-bar fixed inset-x-0 bottom-0 z-30 border-t border-default bg-default pb-[env(safe-area-inset-bottom,0px)] lg:hidden print:hidden"
    :aria-label="label('navigation_sidebar_title', 'Navigation')"
  >
    <ul class="mx-auto flex max-w-2xl">
      <li v-for="section in tabs" :key="section.id" class="min-w-0 flex-1">
        <NuxtLink
          :to="navPageLocation(section.pages[0]!)"
          :aria-current="activeSection === section.id ? 'true' : undefined"
          class="flex h-14 flex-col items-center justify-center gap-1 px-0.5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
          :class="activeSection === section.id ? 'text-primary' : 'text-muted'"
          @click="onNavigate(section.pages[0]!)"
        >
          <UIcon
            :name="activeSection === section.id ? activeNavIcon(section.icon) : section.icon"
            class="size-6"
          />
          <span class="w-full truncate text-center text-2xs font-medium leading-none">{{
            tabLabel(section)
          }}</span>
        </NuxtLink>
      </li>
    </ul>
  </nav>
</template>
