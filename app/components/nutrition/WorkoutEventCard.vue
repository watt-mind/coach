<template>
  <div class="workout-event-card">
    <!-- Workout Block -->
    <div
      class="bg-default rounded-xl p-4 sm:p-5 border border-default shadow-sm relative overflow-hidden group transition-colors"
    >
      <!-- Animated background effect -->
      <div
        class="absolute inset-0 bg-gradient-to-br from-primary-500/10 to-transparent opacity-50 dark:opacity-50"
      />

      <div
        class="relative flex flex-col sm:flex-row sm:items-center justify-between gap-4 cursor-pointer"
        @click="
          () => {
            void navigateTo(
              isCompleted(workout) ? `/workouts/${workout.id}` : `/workouts/planned/${workout.id}`
            )
          }
        "
      >
        <div class="space-y-1 flex-1 min-w-0">
          <div class="flex items-center gap-2 flex-wrap">
            <h3
              class="text-base font-semibold text-highlighted hover:text-primary-500 dark:hover:text-primary-400 transition-colors"
            >
              {{ workout.title }}
            </h3>
            <UBadge
              v-if="strategyLabel"
              variant="soft"
              color="primary"
              size="xs"
              class="font-semibold"
            >
              {{ strategyLabel }}
            </UBadge>
          </div>

          <div class="flex items-center gap-3 text-xs font-medium text-muted">
            <div class="flex items-center gap-1">
              <UIcon name="i-tabler-clock" class="w-3.5 h-3.5" />
              <span>{{
                formatDuration(workout.durationSec || workout.duration || workout.plannedDuration)
              }}</span>
            </div>
            <div v-if="workout.tss" class="flex items-center gap-1">
              <UIcon name="i-tabler-bolt" class="w-3.5 h-3.5 text-yellow-500" />
              <span>{{ Math.round(workout.tss) }} TSS</span>
            </div>
            <div v-if="workout.workIntensity" class="flex items-center gap-1">
              <UIcon name="i-tabler-chart-bar" class="w-3.5 h-3.5 text-primary-500" />
              <span>{{ Math.round(workout.workIntensity * 100) }}% IF</span>
            </div>
          </div>
        </div>

        <!-- Right Side: Mini Chart & Status -->
        <div class="flex items-center gap-4 shrink-0 max-w-full">
          <!-- Mini Chart -->
          <div class="w-20 sm:w-32 flex-shrink-0">
            <!-- Mini Workout Chart (Structured Planned) -->
            <div v-if="!isCompleted(workout) && workout.structuredWorkout" class="opacity-75">
              <MiniWorkoutChart
                :workout="workout"
                :sport-settings="getActivityZones(workout)"
                :preference="getActivityChartPreference(workout)"
                class="w-full h-6 sm:h-8"
              />
            </div>

            <!-- Mini Zone Chart (Completed Streams) -->
            <div v-else-if="isCompleted(workout) && workout.hasStreams" class="opacity-75">
              <MiniZoneChart
                :workout-id="workout.id"
                :auto-load="false"
                :user-zones="getActivityZones(workout)"
              />
            </div>
          </div>

          <div class="flex items-center gap-2">
            <div
              v-if="startTime"
              class="px-3 py-1.5 bg-muted rounded-lg border border-default text-center min-w-[70px]"
            >
              <div class="text-2xs font-medium text-muted leading-none mb-1">
                {{ t('start_label') }}
              </div>
              <div class="text-xs font-semibold text-highlighted leading-none">
                {{ formatTime(startTime) }}
              </div>
            </div>

            <div
              class="px-3 py-1.5 bg-muted rounded-lg border border-default text-center min-w-[70px]"
            >
              <div class="text-2xs font-medium text-muted leading-none mb-1">
                {{ t('status_label') }}
              </div>
              <div
                :class="[
                  'text-xs font-semibold leading-none',
                  isCompleted(workout)
                    ? 'text-green-600 dark:text-green-400'
                    : 'text-primary-600 dark:text-primary-400'
                ]"
              >
                {{ getStatusLabel(workout) }}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import MiniWorkoutChart from '~/components/workouts/MiniWorkoutChart.vue'
  import MiniZoneChart from '~/components/MiniZoneChart.vue'
  import { getSportSettingsForActivity } from '~/utils/sportSettings'
  import { getWorkoutChartPreference } from '~/utils/workoutChartContext'

  const { t } = useTranslate('nutrition')

  const userStore = useUserStore()

  const props = defineProps<{
    workout: any
    workouts?: any[] // Kept for compatibility
    fuelState?: number
    startTime?: Date | string
    endTime?: Date | string
  }>()

  const icon = computed(() => {
    const type = (props.workout.type || '').toLowerCase()
    if (type.includes('run')) return 'i-heroicons-fire'
    if (type.includes('cycle') || type.includes('ride')) return 'i-heroicons-bolt'
    if (type.includes('swim')) return 'i-heroicons-beaker'
    if (type.includes('strength') || type.includes('weight')) return 'i-heroicons-trophy'
    return 'i-heroicons-check-circle'
  })

  function getActivityZones(workout: any) {
    if (!userStore.profile?.sportSettings) return null

    const settings = getSportSettingsForActivity(
      userStore.profile.sportSettings,
      workout.type || ''
    )
    if (!settings) return null

    return {
      ...settings,
      hrZones: settings.hrZones,
      powerZones: settings.powerZones,
      paceZones: settings.paceZones,
      ftp: settings.ftp,
      lthr: settings.lthr,
      maxHr: settings.maxHr,
      thresholdPace: settings.thresholdPace,
      targetPolicy: settings.targetPolicy,
      loadPreference: settings.loadPreference
    }
  }

  function collectStructuredMetricAvailability(workout: any) {
    const hasHr = !!workout.structuredWorkout?.steps?.some((s: any) => s.heartRate)
    const hasPower = !!workout.structuredWorkout?.steps?.some((s: any) => s.power)
    const hasPace = !!workout.structuredWorkout?.steps?.some((s: any) => s.pace)
    return { hasHr, hasPower, hasPace }
  }

  function getActivityChartPreference(workout: any): 'hr' | 'power' | 'pace' {
    return getWorkoutChartPreference(
      workout,
      getActivityZones(workout),
      collectStructuredMetricAvailability(workout)
    )
  }

  const strategyLabel = computed(() => {
    if (props.fuelState === 3) return t.value('gut_training_active')
    if (props.fuelState === 2) return t.value('steady_fueling')
    if (props.fuelState === 1) return t.value('low_intensity')
    return null
  })

  function formatDuration(seconds: number) {
    const s = seconds || props.workout.duration || props.workout.plannedDuration
    if (!s) return '0m'
    const h = Math.floor(s / 3600)
    const m = Math.floor((s % 3600) / 60)
    if (h > 0) return `${h}h ${m}m`
    return `${m}m`
  }

  const formatTime = (date?: Date | string) => {
    if (!date) return ''
    if (typeof date === 'string' && /^\d{2}:\d{2}$/.test(date)) return date
    const d = typeof date === 'string' ? new Date(date) : date
    if (!(d instanceof Date) || isNaN(d.getTime())) return ''
    return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false })
  }

  function getStatusLabel(workout: any) {
    if (
      workout.completed ||
      workout.status === 'completed' ||
      workout.status === 'completed_plan' ||
      workout.completionStatus === 'COMPLETED'
    )
      return t.value('status_completed')
    if (workout.status === 'missed' || workout.completionStatus === 'SKIPPED')
      return t.value('status_skipped')
    return t.value('status_planned')
  }

  function isCompleted(workout: any) {
    return (
      workout.completed ||
      workout.status === 'completed' ||
      workout.status === 'completed_plan' ||
      workout.completionStatus === 'COMPLETED' ||
      workout.source === 'completed'
    )
  }
</script>
