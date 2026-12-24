<template>
  <div class="space-y-4">
    <div class="flex items-center justify-between">
      <h3 class="text-base font-semibold text-highlighted">
        {{ title }}
      </h3>
      <div
        class="px-2 py-0.5 rounded border border-default bg-elevated font-medium text-2xs text-muted"
      >
        {{ t('interval_segments', { count: intervals.length }) }}
      </div>
    </div>

    <div class="overflow-x-auto rounded-xl border border-default">
      <table class="min-w-full divide-y divide-default">
        <thead class="bg-default">
          <tr>
            <th scope="col" class="px-6 py-4 text-left text-xs font-medium text-muted">
              {{ t('interval_metric') }}
            </th>
            <th scope="col" class="px-6 py-4 text-left text-xs font-medium text-muted">
              {{ t('interval_start') }}
            </th>
            <th scope="col" class="px-6 py-4 text-left text-xs font-medium text-muted">
              {{ t('interval_duration') }}
            </th>
            <th scope="col" class="px-6 py-4 text-left text-xs font-medium text-muted">
              {{ t('interval_avg_power') }}
            </th>
            <th scope="col" class="px-6 py-4 text-left text-xs font-medium text-muted">
              {{ t('interval_avg_hr') }}
            </th>
            <th scope="col" class="px-6 py-4 text-left text-xs font-medium text-muted">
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
                ? `bg-${props.color}-500/[0.02]`
                : interval.type === 'STEADY'
                  ? 'bg-cyan-500/[0.02]'
                  : ''
            "
            class="hover:bg-elevated/50 transition-colors cursor-pointer"
            @mouseenter="$emit('interval-hover', interval)"
            @mouseleave="$emit('interval-leave', interval)"
          >
            <td class="px-6 py-4 whitespace-nowrap">
              <div
                class="inline-block px-2 py-0.5 rounded border font-semibold capitalize text-2xs"
                :class="[
                  interval.type === 'WORK'
                    ? `border-${props.color}-500/30 text-${props.color}-500 bg-${props.color}-500/5`
                    : interval.type === 'STEADY'
                      ? 'border-default text-default bg-elevated'
                      : interval.type === 'RECOVERY'
                        ? 'border-default text-info bg-elevated'
                        : 'border-zinc-500/30 text-muted bg-zinc-500/5'
                ]"
              >
                {{ enumLabel(interval.type) }}
              </div>
            </td>
            <td
              class="px-6 py-4 whitespace-nowrap tabular-nums text-xs font-medium text-muted tabular-nums"
            >
              {{ formatTime(interval.start_time) }}
            </td>
            <td
              class="px-6 py-4 whitespace-nowrap text-sm font-semibold text-highlighted tabular-nums"
            >
              {{ formatDuration(interval.duration) }}
            </td>
            <td
              class="px-6 py-4 whitespace-nowrap text-sm font-semibold text-highlighted tabular-nums"
            >
              <span v-if="interval.avg_power"
                >{{ Math.round(interval.avg_power)
                }}<span class="text-xs ml-1 text-muted font-medium opacity-60">W</span></span
              >
              <span v-else class="text-toned">-</span>
            </td>
            <td
              class="px-6 py-4 whitespace-nowrap text-sm font-semibold text-highlighted tabular-nums"
            >
              <span v-if="interval.avg_heartrate"
                >{{ Math.round(interval.avg_heartrate) }}
                <span class="text-xs ml-1 text-muted font-medium opacity-60">bpm</span></span
              >
              <span v-else class="text-toned">-</span>
            </td>
            <td
              class="px-6 py-4 whitespace-nowrap text-sm font-semibold text-highlighted tabular-nums"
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
</script>
