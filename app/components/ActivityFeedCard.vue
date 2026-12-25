<template>
  <div
    :id="'workout-' + workout.id"
    data-mouse-shortcut
    class="group cursor-pointer bg-default border rounded-xl border-default transition-colors hover:border-accented overflow-hidden w-full max-w-full relative flex flex-col"
    @click="
      () => {
        void $emit('click')
      }
    "
  >
    <!-- GHOST BACKGROUND ROUTE -->
    <UiWorkoutRoutePreview
      v-if="workout.summaryPolyline"
      :polyline="workout.summaryPolyline"
      mode="background"
      class="z-0"
    />

    <!-- HEADER SCRIM FOR TITLE POP -->
    <div class="absolute top-0 left-0 right-0 h-32 z-[1] pointer-events-none bg-default" />

    <!-- CONTENT LAYER -->
    <div class="px-4 sm:px-6 py-4 sm:py-5 w-full flex-1 flex flex-col relative z-10">
      <!-- HEADER: METRIC-FIRST BAR -->
      <div class="flex flex-wrap items-center gap-x-8 gap-y-4 pb-4 border-b border-default">
        <!-- Activity Title & Sport Icon -->
        <div class="flex-1 min-w-0 basis-full lg:basis-0">
          <div class="flex items-center gap-3 min-w-0">
            <UiSportIcon :type="workout.type" size="lg" />
            <div class="flex flex-col min-w-0">
              <h2
                class="text-base font-semibold text-highlighted truncate group-hover:text-primary transition-colors"
              >
                <button type="button" class="block max-w-full truncate text-left">
                  {{ workout.title }}
                </button>
              </h2>
              <div class="text-xs text-muted flex items-center gap-2 mt-1">
                <span>{{ formatDateTime(workout.date) }}</span>
              </div>
            </div>
          </div>
        </div>

        <!-- Primary Stats Group (HUD Style) -->
        <div
          class="flex w-full flex-wrap items-center justify-between gap-x-10 gap-y-3 sm:w-auto sm:justify-start"
        >
          <!-- Distance -->
          <div
            v-if="workout.distanceMeters"
            class="flex flex-col items-start sm:items-center gap-1 shrink-0 group/metric"
          >
            <span class="text-xs font-medium text-muted">{{ t('feed_card_distance') }}</span>
            <div class="flex items-baseline gap-1">
              <span
                class="text-xl sm:text-2xl font-semibold tabular-nums transition-all duration-300 text-highlighted"
              >
                {{ distanceValue(workout.distanceMeters) }}
              </span>
              <span class="text-xs font-medium text-muted">{{ distanceUnit }}</span>
            </div>
          </div>

          <!-- Time (Duration) -->
          <div class="flex flex-col items-start sm:items-center gap-1 shrink-0">
            <span class="text-xs font-medium text-muted">{{ t('feed_card_time') }}</span>
            <span class="text-xl sm:text-2xl font-semibold tabular-nums text-highlighted">
              {{ formatDuration(workout.durationSec) }}
            </span>
          </div>

          <!-- TSS -->
          <div
            v-if="getStressScore(workout)"
            class="flex flex-col items-start sm:items-center gap-1 shrink-0 group/tss"
          >
            <span class="text-xs font-medium text-muted">{{ getStressScoreUnit(workout) }}</span>
            <div class="flex items-baseline gap-1">
              <span class="text-xl sm:text-2xl font-semibold tabular-nums text-highlighted">
                {{ Math.round(getStressScore(workout)) }}
              </span>
            </div>
          </div>
        </div>
      </div>

      <!-- CENTERED SECONDARY DATA GRID (Engineering HUD) -->
      <div class="flex items-center justify-center py-4 sm:py-5">
        <div class="grid grid-cols-3 sm:grid-cols-5 gap-x-4 gap-y-4 sm:gap-x-12 max-w-5xl w-full">
          <!-- Avg Power -->
          <div v-if="workout.averageWatts" class="flex flex-col items-center min-w-0">
            <span class="text-xs font-medium text-muted mb-2 truncate">{{
              t('feed_card_avg_power')
            }}</span>
            <div class="flex items-baseline gap-1 truncate">
              <span class="text-base sm:text-lg font-semibold text-highlighted tabular-nums">{{
                workout.averageWatts
              }}</span>
              <span class="text-xs font-medium text-muted">W</span>
            </div>
          </div>

          <!-- Max Power -->
          <div v-if="workout.maxWatts" class="flex flex-col items-center min-w-0">
            <span class="text-xs font-medium text-muted mb-2 truncate">{{
              t('feed_card_max_power')
            }}</span>
            <div class="flex items-baseline gap-1 truncate">
              <span class="text-base sm:text-lg font-semibold text-highlighted tabular-nums">{{
                workout.maxWatts
              }}</span>
              <span class="text-xs font-medium text-muted">W</span>
            </div>
          </div>

          <!-- Avg HR -->
          <div v-if="workout.averageHr" class="flex flex-col items-center min-w-0">
            <span class="text-xs font-medium text-muted mb-2 truncate">{{
              t('feed_card_heart_rate')
            }}</span>
            <div class="flex items-baseline gap-1 truncate">
              <span class="text-base sm:text-lg font-semibold text-highlighted tabular-nums">{{
                workout.averageHr
              }}</span>
              <span class="text-xs font-medium text-muted">bpm</span>
            </div>
          </div>

          <!-- Elevation -->
          <div v-if="workout.elevationGain" class="flex flex-col items-center min-w-0">
            <span class="text-xs font-medium text-muted mb-2 truncate">{{
              t('feed_card_elev_gain')
            }}</span>
            <div class="flex items-baseline gap-1 truncate">
              <span class="text-base sm:text-lg font-semibold text-highlighted tabular-nums">{{
                elevationGainValue(workout.elevationGain)
              }}</span>
              <span class="text-xs font-medium text-muted">{{ elevationUnitLabel }}</span>
            </div>
          </div>

          <!-- Avg Cadence -->
          <div v-if="workout.averageCadence" class="flex flex-col items-center min-w-0">
            <span class="text-xs font-medium text-muted mb-2 truncate">{{
              t('feed_card_cadence')
            }}</span>
            <div class="flex items-baseline gap-1 truncate">
              <span class="text-base sm:text-lg font-semibold text-highlighted tabular-nums">{{
                workout.averageCadence
              }}</span>
              <span class="text-xs font-medium text-muted">rpm</span>
            </div>
          </div>
        </div>
      </div>

      <!-- FOOTER: METADATA & HARDWARE TAGS -->
      <div
        class="flex flex-wrap justify-between items-center gap-3 w-full min-w-0 mt-auto pt-3 border-t border-default"
      >
        <div class="flex flex-col gap-2 min-w-0">
          <div
            v-if="workout.deviceName && workout.source !== 'garmin'"
            class="text-xs text-muted flex items-center gap-2"
          >
            <UIcon name="i-ph-watch-bold" class="w-3.5 h-3.5 opacity-40" />
            <span class="truncate">{{ workout.deviceName }}</span>
          </div>

          <!-- Hardware-style Tags -->
          <div v-if="workout.tags?.length" class="flex flex-wrap gap-2 items-center">
            <span
              v-for="tag in workout.tags?.slice(0, 3)"
              :key="tag"
              class="text-xs font-medium px-2.5 py-1 rounded bg-elevated text-muted border border-default capitalize"
            >
              {{ tag }}
            </span>
          </div>
        </div>

        <!-- Source: shown unaltered, as the brand rules of Strava and Garmin ask -->
        <div class="ml-auto">
          <UiDataAttribution
            v-if="
              [
                'strava',
                'garmin',
                'zwift',
                'apple_health',
                'whoop',
                'intervals',
                'withings',
                'hevy',
                'wahoo'
              ].includes(workout.source)
            "
            :provider="workout.source"
            :device-name="workout.deviceName"
            mode="minimal"
          />
          <span v-else class="text-xs font-medium text-muted">{{
            getWorkoutSourceLabel(workout)
          }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { getStressScore, getStressScoreUnit } from '~~/shared/training-load'
  import { useTranslate } from '@tolgee/vue'
  import { getWorkoutSourceLabel } from '~/utils/workout-source'
  import { convertElevation, getElevationUnitLabel } from '~/utils/metrics'

  const { t } = useTranslate('workout')

  const { distanceValue, distanceUnit } = useDistanceUnits()

  const { formatDateTime } = useFormat()
  const userStore = useUserStore()

  const props = defineProps<{
    workout: any
  }>()

  defineEmits<{
    click: []
  }>()

  function formatDuration(seconds: number): string {
    const h = Math.floor(seconds / 3600)
    const m = Math.floor((seconds % 3600) / 60)
    const s = seconds % 60
    if (h > 0) return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
    return `${m}:${s.toString().padStart(2, '0')}`
  }

  function elevationGainValue(meters: number): number {
    return Math.round(convertElevation(meters, userStore.profile?.distanceUnits || 'Kilometers'))
  }

  const elevationUnitLabel = computed(() =>
    getElevationUnitLabel(userStore.profile?.distanceUnits || 'Kilometers')
  )
</script>
