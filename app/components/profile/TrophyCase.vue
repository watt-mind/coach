<script setup lang="ts">
  import { useIntervalFn, useNow } from '@vueuse/core'
  import { useTranslate } from '@tolgee/vue'
  import { personalBestLabel, personalBestOrder, personalBestTime } from '~/utils/personal-bests'

  const { t } = useTranslate('profile')
  const NuxtLink = resolveComponent('NuxtLink')
  const { formatRelative } = useCoachingRelativeTime()
  const { formatUserDate, formatDateUTC, timezone } = useFormat()
  const now = useNow({ scheduler: (cb) => useIntervalFn(cb, 60_000) })
  const today = computed(() => new Date(formatUserDate(now.value, timezone.value)))

  const { elevationUnit, elevationValue } = useDistanceUnits()

  const props = defineProps<{
    personalBests: any[]
    pendingBackfill?: boolean
  }>()

  const categories = computed(() => [
    { id: 'RUN', title: t.value('trophy_title_run'), icon: getWorkoutIcon('Run'), color: 'blue' },
    {
      id: 'CYCLE',
      title: t.value('trophy_title_cycle'),
      icon: getWorkoutIcon('Ride'),
      color: 'green'
    },
    {
      id: 'SWIM',
      title: t.value('trophy_title_swim'),
      icon: getWorkoutIcon('Swim'),
      color: 'cyan'
    },
    {
      id: 'WHEELCHAIR',
      title: t.value('trophy_title_wheelchair'),
      icon: getWorkoutIcon('Wheelchair'),
      color: 'blue'
    },
    {
      id: 'HANDCYCLE',
      title: t.value('trophy_title_handcycle'),
      icon: getWorkoutIcon('Handcycle'),
      color: 'green'
    },
    { id: 'OTHER', title: t.value('trophy_title_other'), icon: 'i-ph-trophy-bold', color: 'gray' }
  ])

  const pbsByCategory = computed(() => {
    const map: Record<string, any[]> = {}
    if (!props.personalBests) return map

    const sorted = [...props.personalBests].sort(
      (a, b) => personalBestOrder(a.type) - personalBestOrder(b.type)
    )

    sorted.forEach((pb) => {
      if (!pb || !pb.category) return
      if (!map[pb.category]) map[pb.category] = []
      map[pb.category]!.push(pb)
    })
    return map
  })

  function formatValue(pb: any) {
    if (pb.unit === 'm') return formatNumber(elevationValue(pb.value))
    if (pb.unit === 's') return personalBestTime(pb.value)
    return `${Math.round(pb.value)}`
  }

  function getHumanDate(date: string | Date) {
    try {
      const d = new Date(date)
      // The days of the profile's time zone, not of the device
      const day = formatUserDate(d, timezone.value)
      const dayBefore = (days: number) =>
        formatDateUTC(new Date(today.value.getTime() - days * 24 * 60 * 60 * 1000), 'yyyy-MM-dd')
      if (day === dayBefore(0)) return t.value('trophy_today')
      if (day === dayBefore(1)) return t.value('trophy_yesterday')
      return formatRelative(d)
    } catch (e) {
      return ''
    }
  }

  function isRecent(date: string | Date) {
    const d = new Date(date)
    const thirtyDaysAgo = new Date(now.value)
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30)
    return d > thirtyDaysAgo
  }

  const activeCategories = computed(() => {
    return categories.value.filter((c) => pbsByCategory.value[c.id])
  })
</script>

<template>
  <div class="space-y-4">
    <section
      v-for="cat in activeCategories"
      :key="cat.id"
      class="rounded-xl border border-default bg-default p-4 sm:p-5"
    >
      <h2 class="flex items-center gap-2 text-base font-semibold text-highlighted">
        <UIcon :name="cat.icon" class="size-4 shrink-0 text-muted" />
        {{ cat.title }}
      </h2>

      <ul class="mt-2 divide-y divide-default">
        <li v-for="pb in pbsByCategory[cat.id]" :key="pb.id">
          <component
            :is="pb.workoutId ? NuxtLink : 'div'"
            :to="pb.workoutId ? `/workouts/${pb.workoutId}` : undefined"
            class="flex items-center gap-3 py-2.5"
            :class="pb.workoutId && 'hover:bg-muted'"
          >
            <span class="min-w-0 flex-1">
              <span class="flex items-center gap-1.5 text-sm text-default">
                {{ personalBestLabel(t, pb.type) }}
                <UIcon
                  v-if="isRecent(pb.date)"
                  name="i-ph-trophy-bold"
                  class="size-3.5 text-warning"
                  :title="t('trophy_new_record')"
                  :aria-label="t('trophy_new_record')"
                />
              </span>
            </span>
            <span class="text-lg font-semibold tabular-nums text-highlighted">
              {{ formatValue(pb) }}
              <span v-if="pb.unit !== 's'" class="text-sm font-normal text-muted">
                {{ pb.unit === 'm' ? elevationUnit : pb.unit }}
              </span>
            </span>
            <span class="w-24 text-right text-sm text-muted">{{ getHumanDate(pb.date) }}</span>
            <UIcon
              name="i-ph-caret-right-bold"
              class="size-3.5 text-dimmed"
              :class="!pb.workoutId && 'invisible'"
            />
          </component>
        </li>
      </ul>
    </section>

    <UiPageSkeleton v-if="personalBests.length === 0 && pendingBackfill" />

    <UiEmptyState
      v-else-if="personalBests.length === 0"
      icon="i-ph-trophy-bold"
      :title="t('trophy_empty_title')"
      :description="t('trophy_empty_description')"
    >
      <UButton to="/activities">
        {{ t('trophy_empty_cta') }}
      </UButton>
    </UiEmptyState>
  </div>
</template>
