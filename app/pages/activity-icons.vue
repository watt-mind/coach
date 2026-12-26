<template>
  <UDashboardPanel>
    <template #header>
      <UDashboardNavbar :title="t('activity_icons_title')"
        ><template #leading><UDashboardSidebarCollapse /></template
      ></UDashboardNavbar>
    </template>

    <template #body>
      <div>
        <UCard>
          <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-6">
            <div
              v-for="type in activityTypes"
              :key="type"
              class="flex flex-col items-center justify-center transition-colors"
            >
              <UiSportIcon :type="type" size="lg" />
              <span class="max-w-full break-words text-center text-sm font-semibold">
                {{ activityTypeLabel(type) }}
              </span>
            </div>
          </div>
        </UCard>
      </div>
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { WORKOUT_ICONS } from '~/utils/activity-types'

  definePageMeta({
    middleware: ['auth', 'admin']
  })

  const { t } = useTranslate('common')

  const { activityTypeLabel } = useEnumLabel()
  const activityTypes = Object.keys(WORKOUT_ICONS)

  useHead({
    title: () => t.value('activity_icons_meta_title')
  })
</script>
