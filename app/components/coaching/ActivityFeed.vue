<template>
  <UCard
    class="h-full flex flex-col"
    :ui="{ ...mobileListCardUi, body: 'p-0 sm:p-0', header: 'p-4 pb-3 sm:p-5 sm:pb-3' }"
  >
    <template #header>
      <div class="flex items-center gap-2">
        <UIcon name="i-ph-clock-bold" class="w-5 h-5 text-primary" />
        <h2 class="text-base font-semibold text-highlighted">{{ t('feed_title') }}</h2>
      </div>
    </template>

    <div v-if="loading" class="p-4 space-y-4">
      <div v-for="i in 5" :key="i" class="flex gap-3">
        <USkeleton class="h-10 w-10 rounded-full shrink-0" />
        <div class="space-y-2 flex-1">
          <USkeleton class="h-4 w-3/4" />
          <USkeleton class="h-3 w-1/2" />
        </div>
      </div>
    </div>

    <div v-else-if="feed.length === 0" class="text-center py-12 px-4">
      <UIcon name="i-ph-calendar-blank-bold" class="w-12 h-12 mx-auto text-dimmed mb-3" />
      <p class="text-sm text-muted">{{ t('feed_empty') }}</p>
    </div>

    <div v-else class="flex-1 overflow-y-auto max-h-[600px] scrollbar-hide">
      <div v-for="group in groupedFeed" :key="group.dateLabel" class="relative">
        <!-- Day Header -->
        <div class="sticky top-0 z-10 bg-muted px-4 py-2 sm:px-5 border-y border-default">
          <span class="text-xs font-medium text-muted">
            {{ group.dateLabel }}
          </span>
        </div>

        <!-- Group Items -->
        <div class="space-y-6 p-4 sm:px-5">
          <div v-for="item in group.items" :key="item.id" class="flex gap-3 relative group">
            <UAvatar
              :src="item.athlete.image"
              :alt="item.athlete.name"
              size="sm"
              class="shrink-0"
            />

            <div class="flex-1 min-w-0">
              <div class="flex items-center justify-between gap-2">
                <p class="text-xs font-semibold text-highlighted truncate">
                  {{ item.athlete.name }}
                </p>
                <span class="text-xs font-medium text-muted whitespace-nowrap">
                  {{ formatTime(item.date) }}
                </span>
              </div>

              <NuxtLink :to="item.link" class="block mt-1 hover:underline">
                <div class="flex items-center gap-2">
                  <UiSportIcon :type="item.activityType" size="xs" />
                  <p class="text-xs font-semibold text-default truncate">
                    {{ item.title }}
                  </p>
                </div>
                <p class="text-xs text-muted mt-0.5 pl-6">
                  {{ describe(item) }}
                </p>
              </NuxtLink>
            </div>
          </div>
        </div>
      </div>
    </div>
  </UCard>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { mobileListCardUi } from '~/utils/mobile-surface-ui'

  const props = defineProps<{
    feed: any[]
    loading?: boolean
  }>()

  const { formatDate, getUserLocalDate, timezone } = useFormat()
  const { formatLocalizedDate } = useLocalizedDate()
  const { t } = useTranslate('coaching')
  const { activityTypeLabel } = useEnumLabel()

  const groupedFeed = computed(() => {
    const groups: Record<string, any[]> = {}

    props.feed.forEach((item) => {
      const label = getDateLabel(item.date)
      if (!groups[label]) {
        groups[label] = []
      }
      groups[label].push(item)
    })

    return Object.entries(groups).map(([label, items]) => ({
      dateLabel: label,
      items
    }))
  })

  // The server writes the sport's stored name into the description, such as "90 min • Ride".
  function describe(item: { description: string; activityType?: string | null }) {
    if (!item.activityType) return item.description
    return item.description.replace(item.activityType, activityTypeLabel(item.activityType))
  }

  function formatTime(date: string) {
    return formatDate(new Date(date), 'HH:mm')
  }

  function getDateLabel(date: string | Date): string {
    if (!date) return ''
    const d = new Date(date)
    const today = getUserLocalDate()
    const yesterday = new Date(today)
    yesterday.setDate(yesterday.getDate() - 1)

    const dateStr = formatDate(d, 'yyyy-MM-dd')
    const todayStr = formatDate(today, 'yyyy-MM-dd')
    const yesterdayStr = formatDate(yesterday, 'yyyy-MM-dd')

    if (dateStr === todayStr) return t.value('calendar_today')
    if (dateStr === yesterdayStr) return t.value('feed_yesterday')
    return formatLocalizedDate(d, {
      weekday: 'long',
      month: 'short',
      day: 'numeric',
      timeZone: timezone.value
    })
  }
</script>
