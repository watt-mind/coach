<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { isToday, isYesterday } from 'date-fns'

  const { t } = useTranslate('profile')
  const { formatRelative } = useCoachingRelativeTime()

  const { elevationUnit, elevationValue } = useDistanceUnits()

  const props = defineProps<{
    personalBests: any[]
  }>()

  const categories = computed(() => [
    { id: 'RUN', title: t.value('trophy_title_run'), icon: 'i-lucide-sparkles', color: 'blue' },
    { id: 'CYCLE', title: t.value('trophy_title_cycle'), icon: 'i-lucide-zap', color: 'green' },
    {
      id: 'SWIM',
      title: t.value('trophy_title_swim'),
      icon: 'i-lucide-flask-conical',
      color: 'cyan'
    },
    { id: 'OTHER', title: t.value('trophy_title_other'), icon: 'i-lucide-trophy', color: 'gray' }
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

  function getSportIcon(pb: any) {
    if (pb.type.includes('POWER')) return 'i-lucide-zap'
    if (pb.type.includes('ELEVATION')) return 'i-lucide-mountain'
    if (pb.category === 'RUN') return 'i-lucide-footprints'
    if (pb.category === 'CYCLE') return 'i-lucide-bike'
    return 'i-lucide-trophy'
  }

  const activeCategories = computed(() => {
    return categories.value.filter((c) => pbsByCategory.value[c.id])
  })
</script>

<template>
  <div class="space-y-10">
    <div v-for="cat in activeCategories" :key="cat.id" class="space-y-4">
      <!-- Section Header -->
      <div class="flex items-center gap-4 px-4 sm:px-0">
        <div class="p-2 rounded-lg bg-elevated text-highlighted">
          <UIcon :name="cat.icon" class="w-6 h-6" />
        </div>
        <div>
          <h3 class="text-base font-semibold text-highlighted">
            {{ cat.title }}
          </h3>
          <p class="text-xs font-medium text-muted">
            {{ t('trophy_subtitle') }}
          </p>
        </div>
        <div class="flex-1 border-b border-dashed border-default ml-2" />
      </div>

      <!-- Trophy Grid -->
      <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 px-4 sm:gap-6 sm:px-0">
        <div
          v-for="pb in pbsByCategory[cat.id]"
          :key="pb.id"
          class="relative overflow-hidden p-4 sm:p-6 rounded-xl flex flex-col justify-between h-full group bg-default border border-default shadow-xs"
        >
          <div class="relative">
            <!-- Top Header: Icon + Badge -->
            <div class="flex items-start justify-between mb-6">
              <div class="p-2.5 rounded-lg bg-elevated">
                <UIcon :name="getSportIcon(pb)" class="w-6 h-6 text-primary-500" />
              </div>

              <UBadge
                v-if="isRecent(pb.date)"
                color="warning"
                variant="subtle"
                icon="i-lucide-sparkles"
                class="rounded-full"
              >
                {{ t('trophy_new_record') }}
              </UBadge>

              <div
                v-else-if="heroTypes.includes(pb.type)"
                class="w-12 h-12 rounded-full border border-amber-400/40 text-amber-500 flex items-center justify-center bg-amber-400/5"
              >
                <UIcon name="i-lucide-trophy" class="w-6 h-6" />
              </div>
            </div>

            <!-- Value & Label -->
            <div class="space-y-3">
              <div class="text-xs font-medium text-muted ml-1">
                {{ formatType(pb.type) }}
              </div>
              <div class="flex items-baseline gap-4">
                <span
                  class="text-3xl font-bold text-highlighted tracking-tight tabular-nums leading-none"
                >
                  {{ formatValue(pb) }}
                </span>
                <span v-if="pb.unit !== 's'" class="text-xl font-bold text-muted">
                  {{ pb.unit === 'm' ? elevationUnit : pb.unit }}
                </span>
              </div>
            </div>

            <!-- Secondary Stats / Context -->
            <div v-if="pb.metadata || pb.workout" class="mt-6 flex flex-wrap gap-x-6 gap-y-3 ml-1">
              <div
                v-if="pb.metadata?.avgHr || pb.workout?.averageHr"
                class="flex items-center gap-2 group/stat"
              >
                <div
                  class="w-9 h-9 rounded-lg bg-elevated/50 flex items-center justify-center border border-default group-hover/stat:border-red-500/30 transition-colors"
                >
                  <UIcon name="i-lucide-heart" class="w-6 h-6 text-red-500/60" />
                </div>
                <div>
                  <div class="text-xs font-medium text-muted mb-0.5">
                    {{ t('trophy_avg_hr') }}
                  </div>
                  <span class="text-base font-semibold text-default tabular-nums">
                    {{ pb.metadata?.avgHr || pb.workout?.averageHr }}
                    <span class="text-2xs text-muted">bpm</span>
                  </span>
                </div>
              </div>
              <div
                v-if="pb.metadata?.avgCadence || pb.workout?.averageCadence"
                class="flex items-center gap-2 group/stat"
              >
                <div
                  class="w-9 h-9 rounded-lg bg-elevated/50 flex items-center justify-center border border-default group-hover/stat:border-blue-500/30 transition-colors"
                >
                  <UIcon name="i-lucide-rotate-cw" class="w-6 h-6 text-blue-500/60" />
                </div>
                <div>
                  <div class="text-xs font-medium text-muted mb-0.5">
                    {{ t('trophy_avg_cadence') }}
                  </div>
                  <span class="text-base font-semibold text-default tabular-nums">
                    {{ pb.metadata?.avgCadence || pb.workout?.averageCadence }}
                    <span class="text-2xs text-muted">rpm</span>
                  </span>
                </div>
              </div>
            </div>
          </div>

          <!-- Footer: Date + Action -->
          <div class="mt-6 pt-4 border-t border-default flex items-end justify-between ml-1">
            <div class="flex flex-col gap-1.5">
              <div class="text-xs font-medium text-muted">
                {{ t('trophy_achieved') }}
              </div>
              <div class="text-base font-semibold text-default">
                {{ getHumanDate(pb.date) }}
              </div>
            </div>

            <UButton
              v-if="pb.workoutId"
              :aria-label="$t({ key: 'a11y_open', ns: 'common' })"
              :to="`/workouts/${pb.workoutId}`"
              icon="i-lucide-arrow-right"
              color="neutral"
              variant="ghost"
              size="xl"
              class="rounded-full"
            />
          </div>
        </div>
      </div>
    </div>

    <!-- Empty State -->
    <div
      v-if="personalBests.length === 0"
      class="text-center py-32 bg-muted/50 backdrop-blur-md rounded-xl border-2 border-dashed border-default max-w-2xl mx-auto"
    >
      <div
        class="w-24 h-24 bg-default rounded-xl shadow-sm flex items-center justify-center mx-auto mb-8 transform -rotate-12 border border-default"
      >
        <UIcon name="i-lucide-trophy" class="w-12 h-12 text-gray-200" />
      </div>
      <h3 class="text-base font-semibold text-highlighted">
        {{ t('trophy_empty_title') }}
      </h3>
      <p class="text-base text-muted max-w-sm mx-auto mt-3 font-medium leading-relaxed">
        {{ t('trophy_empty_description') }}
      </p>
      <UButton
        color="primary"
        variant="solid"
        size="xl"
        class="mt-10 font-semibold rounded-xl px-10 py-4 shadow-sm"
        to="/activities"
      >
        {{ t('trophy_empty_cta') }}
      </UButton>
    </div>
  </div>
</template>
