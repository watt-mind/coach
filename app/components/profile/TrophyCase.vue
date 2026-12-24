<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { isToday, isYesterday } from 'date-fns'

  const { t } = useTranslate('profile')
  const NuxtLink = resolveComponent('NuxtLink')
  const { formatRelative } = useCoachingRelativeTime()

  const { elevationUnit, elevationValue } = useDistanceUnits()

  const props = defineProps<{
    personalBests: any[]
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
    { id: 'OTHER', title: t.value('trophy_title_other'), icon: 'i-ph-trophy-bold', color: 'gray' }
  ])

  // Major milestones that should be "featured" heroes
  const heroTypes = ['RUN_5K', 'POWER_20M', 'ELEVATION_GAIN']
  const featuredTypes = ['RUN_10K', 'POWER_1M', 'POWER_5M', 'RUN_1K']

  const pbsByCategory = computed(() => {
    const map: Record<string, any[]> = {}
    if (!props.personalBests) return map

    // Sort: Heroes first, then Featured, then others
    const sorted = [...props.personalBests].sort((a, b) => {
      const getPriority = (type: string) => {
        if (heroTypes.includes(type)) return 0
        if (featuredTypes.includes(type)) return 1
        return 2
      }
      return getPriority(a.type) - getPriority(b.type)
    })

    sorted.forEach((pb) => {
      if (!pb || !pb.category) return
      if (!map[pb.category]) map[pb.category] = []
      map[pb.category]!.push(pb)
    })
    return map
  })

  function formatValue(pb: any) {
    if (pb.unit === 'm') return `${elevationValue(pb.value)}`
    if (pb.unit === 's') {
      const mins = Math.floor(pb.value / 60)
      const secs = Math.floor(pb.value % 60)
      if (mins > 60) {
        const hrs = Math.floor(mins / 60)
        const rmins = mins % 60
        return `${hrs}:${rmins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`
      }
      return `${mins}:${secs.toString().padStart(2, '0')}`
    }
    return `${Math.round(pb.value)}`
  }

  function formatType(type: string) {
    if (type === 'ELEVATION_GAIN') return t.value('trophy_max_climb')
    if (type.startsWith('POWER_')) {
      const duration = type.slice('POWER_'.length).replace(/_/g, ' ')
      return t.value('trophy_peak_power', { duration })
    }
    return type.replace(/_/g, ' ').replace('RUN ', '')
  }

  function getHumanDate(date: string | Date) {
    try {
      const d = new Date(date)
      if (isToday(d)) return t.value('trophy_today')
      if (isYesterday(d)) return t.value('trophy_yesterday')
      return formatRelative(d)
    } catch (e) {
      return ''
    }
  }

  function isRecent(date: string | Date) {
    const d = new Date(date)
    const thirtyDaysAgo = new Date()
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30)
    return d > thirtyDaysAgo
  }

  function context(pb: any) {
    const heartRate = pb.metadata?.avgHr || pb.workout?.averageHr
    const cadence = pb.metadata?.avgCadence || pb.workout?.averageCadence
    return [heartRate && `${heartRate} bpm`, cadence && `${cadence} rpm`]
      .filter(Boolean)
      .join(' · ')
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
                {{ formatType(pb.type) }}
                <UIcon
                  v-if="isRecent(pb.date)"
                  name="i-ph-trophy-bold"
                  class="size-3.5 text-warning"
                  :title="t('trophy_new_record')"
                  :aria-label="t('trophy_new_record')"
                />
              </span>
              <span v-if="context(pb)" class="block truncate text-xs text-muted">
                {{ context(pb) }}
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

    <UiEmptyState
      v-if="personalBests.length === 0"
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
