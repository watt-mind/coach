<template>
  <div class="space-y-4">
    <div class="flex items-center justify-between gap-3">
      <h3 class="text-base font-semibold text-highlighted">
        {{ title }}
      </h3>
      <span class="shrink-0 whitespace-nowrap text-sm text-muted">
        {{ t('interval_segments', { count: intervals.length }) }}
      </span>
    </div>

    <div
      class="overflow-x-auto rounded-xl border border-default"
      role="region"
      tabindex="0"
      :aria-label="title"
    >
      <table class="min-w-full divide-y divide-default">
        <thead class="bg-default">
          <tr>
            <th scope="col" class="px-3 sm:px-6 py-3 text-left text-xs font-medium text-muted">
              {{ t('interval_type') }}
            </th>
            <th scope="col" class="px-3 sm:px-6 py-3 text-left text-xs font-medium text-muted">
              {{ t('interval_start') }}
            </th>
            <th scope="col" class="px-3 sm:px-6 py-3 text-left text-xs font-medium text-muted">
              {{ t('interval_duration') }}
            </th>
            <th scope="col" class="px-3 sm:px-6 py-3 text-left text-xs font-medium text-muted">
              {{ t('interval_avg_power') }}
            </th>
            <th scope="col" class="px-3 sm:px-6 py-3 text-left text-xs font-medium text-muted">
              {{ t('interval_avg_hr') }}
            </th>
            <th scope="col" class="px-3 sm:px-6 py-3 text-left text-xs font-medium text-muted">
              {{ showSpeed ? t('interval_avg_speed') : t('interval_avg_pace') }}
            </th>
          </tr>
        </thead>
        <tbody class="bg-default divide-y divide-default">
          <tr
            v-for="(interval, index) in intervals"
            :key="index"
            class="hover:bg-muted transition-colors"
            @mouseenter="$emit('interval-hover', interval)"
            @mouseleave="$emit('interval-leave', interval)"
          >
            <td class="px-3 sm:px-6 py-3 whitespace-nowrap">
              <UBadge
                :color="interval.type === 'WORK' ? 'primary' : 'neutral'"
                :variant="interval.type === 'WORK' ? 'subtle' : 'soft'"
                size="sm"
              >
                {{ enumLabel(interval.type) }}
              </UBadge>
            </td>
            <td class="px-3 sm:px-6 py-3 whitespace-nowrap text-sm text-muted tabular-nums">
              {{ formatTime(interval.start_time) }}
            </td>
            <td
              class="px-3 sm:px-6 py-3 whitespace-nowrap text-sm font-semibold text-highlighted tabular-nums"
            >
              {{ formatDuration(getIntervalSeconds(interval)) }}
            </td>
            <td
              class="px-3 sm:px-6 py-3 whitespace-nowrap text-sm font-semibold text-highlighted tabular-nums"
            >
              <span v-if="interval.avg_power"
                >{{ Math.round(interval.avg_power)
                }}<span class="text-xs ml-1 text-muted font-medium">W</span></span
              >
              <span v-else class="text-toned">-</span>
            </td>
            <td
              class="px-3 sm:px-6 py-3 whitespace-nowrap text-sm font-semibold text-highlighted tabular-nums"
            >
              <span v-if="interval.avg_heartrate"
                >{{ Math.round(interval.avg_heartrate)
                }}<span class="text-xs ml-1 text-muted font-medium">bpm</span></span
              >
              <span v-else class="text-toned">-</span>
            </td>
            <td
              class="px-3 sm:px-6 py-3 whitespace-nowrap text-sm font-semibold text-highlighted tabular-nums"
            >
              <span v-if="interval.avg_pace">{{ formatPace(interval.avg_pace) }}</span>
              <span v-else class="text-toned">-</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { formatActivityPace, formatVelocity } from '~/utils/metrics'
  import { getIntervalSeconds } from '~/utils/workout-execution'

  const { t } = useTranslate('workout')
  const { enumLabel } = useEnumLabel()

  const props = defineProps<{
    intervals: any[]
    title: string
    /** Rides show speed; other sports show pace. */
    showSpeed?: boolean
    /** Swims show their pace per 100 m. */
    activityType?: string | null
  }>()

  defineEmits(['interval-hover', 'interval-leave'])

  const userStore = useUserStore()
  const distanceUnits = computed(() => userStore.profile?.distanceUnits || 'Kilometers')

  function formatDuration(seconds: number) {
    const total = Math.round(seconds)
    const mins = Math.floor(total / 60)
    const secs = total % 60
    return `${mins}:${secs.toString().padStart(2, '0')}`
  }

  function formatTime(seconds: number) {
    const total = Math.round(seconds)
    const mins = Math.floor(total / 60)
    const secs = total % 60
    return `${mins}:${secs.toString().padStart(2, '0')}`
  }

  function formatPace(mps: number) {
    if (!mps) return '-'
    if (props.showSpeed) return formatVelocity(mps, distanceUnits.value)
    return formatActivityPace(1000 / mps, distanceUnits.value, props.activityType)
  }
</script>
