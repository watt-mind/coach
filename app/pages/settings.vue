<template>
  <UDashboardPanel id="settings">
    <template #header>
      <UDashboardNavbar :ui="{ title: 'hidden!' }" :title="t('navigation_settings_title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>

      <UDashboardToolbar>
        <LayoutMobileToolbarTabs
          :items="settingsTabs"
          :active-id="activeSettingsTab"
          :select-label="t('navigation_settings_title')"
          @select="navigateToSettingsTab"
        />
      </UDashboardToolbar>
    </template>

    <template #body>
      <!-- The title stays in the same place from tab to tab, so nothing is centered here. -->
      <div class="w-full pt-3 sm:pt-5" :class="!isFullWidth && 'max-w-4xl'">
        <NuxtPage />
      </div>
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('common')
  const { t: tSettings } = useTranslate('settings')
  const { t: tShare } = useTranslate('share')
  const route = useRoute()

  const settingsTabs = computed(() => [
    {
      id: '/settings/apps',
      label: tSettings.value('apps_header'),
      icon: 'i-ph-plug-bold'
    },
    {
      id: '/settings/ai',
      label: t.value('navigation_settings_ai_coach'),
      icon: 'i-ph-sparkle-bold'
    },
    {
      id: '/settings/billing',
      label: t.value('navigation_settings_billing'),
      icon: 'i-ph-credit-card-bold'
    },
    {
      id: '/settings/sharing',
      label: tShare.value('links_header'),
      icon: 'i-ph-share-network-bold'
    },
    {
      id: '/settings/developer',
      label: t.value('navigation_settings_developer'),
      icon: 'i-ph-code-bold'
    },
    {
      id: '/settings/danger',
      label: t.value('navigation_settings_danger_zone'),
      icon: 'i-ph-warning-bold'
    }
  ])

  const activeSettingsTab = computed(() => {
    // Reached from the Developer page, and not a tab of their own.
    if (['/settings/changelog', '/settings/release-notes'].includes(route.path)) {
      return '/settings/developer'
    }
    const match = settingsTabs.value.find((tab) => isActive(tab.id))
    return match?.id || '/settings/apps'
  })

  function navigateToSettingsTab(path: string) {
    void navigateTo(path)
  }

  definePageMeta({
    middleware: 'auth'
  })

  useHead({
    title: () => t.value('navigation_settings_title'),
    meta: [
      {
        name: 'description',
        content: () => tSettings.value('settings_meta_description')
      }
    ]
  })

  function isActive(path: string): boolean {
    return route.path === path
  }

  const isFullWidth = computed(() => {
    return (
      route.path === '/settings/ai' ||
      route.path.startsWith('/settings/llm') ||
      route.path === '/settings/billing'
    )
  })
</script>
