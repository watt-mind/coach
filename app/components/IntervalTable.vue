<template>
  <div class="space-y-4">
    <div class="flex items-center justify-between gap-3">
      <h3 class="text-base font-semibold text-highlighted">
        {{ title }}
      </h3>
      <div
        class="shrink-0 whitespace-nowrap px-2 py-0.5 rounded border border-default bg-default font-medium text-2xs text-muted"
      >
        {{ t('interval_segments', { count: intervals.length }) }}
      </div>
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
              {{ t('interval_metric') }}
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
            :class="
              interval.type === 'WORK'
                ? workTone.row
                : interval.type === 'STEADY'
                  ? 'bg-data-cyan/5'
                  : ''
            "
            class="hover:bg-muted transition-colors cursor-pointer"
            @mouseenter="$emit('interval-hover', interval)"
            @mouseleave="$emit('interval-leave', interval)"
          >
            <td class="px-3 sm:px-6 py-3 whitespace-nowrap">
              <div
                class="inline-block px-2 py-0.5 rounded border font-semibold capitalize text-2xs"
                :class="[
                  interval.type === 'WORK'
                    ? workTone.badge
                    : interval.type === 'STEADY'
                      ? 'border-default text-default bg-elevated'
                      : interval.type === 'RECOVERY'
                        ? 'border-default text-info bg-elevated'
                        : 'border-default text-muted bg-muted'
                ]"
              >
                {{ enumLabel(interval.type) }}
              </div>
            </td>
            <td
              class="px-3 sm:px-6 py-3 whitespace-nowrap tabular-nums text-xs font-medium text-muted tabular-nums"
            >
              {{ formatTime(interval.start_time) }}
            </td>
            <td
              class="px-3 sm:px-6 py-3 whitespace-nowrap text-sm font-semibold text-highlighted tabular-nums"
            >
              {{ formatDuration(interval.duration) }}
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
                >{{ Math.round(interval.avg_heartrate) }}
                <span class="text-xs ml-1 text-muted font-medium">bpm</span></span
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
  import { formatPace as formatPaceShared, formatVelocity } from '~/utils/metrics'

  const { t } = useTranslate('workout')

  const props = withDefaults(
    defineProps<{
      intervals: any[]
      title: string
      color?: string
      /** Rides show speed; other sports show pace. */
      showSpeed?: boolean
    }>(),
    {
      color: 'primary'
    }
  )

  defineEmits(['interval-hover', 'interval-leave'])

  const userStore = useUserStore()
  const distanceUnits = computed(() => userStore.profile?.distanceUnits || 'Kilometers')

  function formatDuration(seconds: number) {
    const mins = Math.floor(seconds / 60)
    const secs = Math.round(seconds % 60)
    return `${mins}:${secs.toString().padStart(2, '0')}`
  }

  function formatTime(seconds: number) {
    const mins = Math.floor(seconds / 60)
    const secs = Math.round(seconds % 60)
    return `${mins}:${secs.toString().padStart(2, '0')}`
  }

  function formatPace(mps: number) {
    if (!mps) return '-'
    if (props.showSpeed) return formatVelocity(mps, distanceUnits.value)
    return formatPaceShared(1000 / mps, distanceUnits.value)
  }

  const WORK_TONES: Record<string, { row: string; badge: string }> = {
    primary: { row: 'bg-primary/5', badge: 'border-primary/30 text-primary bg-primary/10' },
    amber: { row: 'bg-warning/5', badge: 'border-warning/30 text-warning bg-warning/10' },
    blue: { row: 'bg-info/5', badge: 'border-info/30 text-info bg-info/10' },
    zinc: { row: '', badge: 'border-default text-muted bg-muted' }
  }

  const workTone = computed(() => WORK_TONES[props.color] ?? WORK_TONES.primary!)
</script>
