<template>
  <div class="border-t border-default p-4 sm:p-5">
    <h3 class="text-base font-semibold text-highlighted mb-4">
      {{ t('zone_week_title') }}
    </h3>

    <div v-if="hasData" class="space-y-4">
      <!-- Stacked Horizontal Bar -->
      <div
        class="h-8 w-full rounded-md overflow-hidden flex relative bg-elevated"
        aria-hidden="true"
      >
        <div
          v-for="(zone, index) in zones"
          :key="index"
          class="h-full relative group first:rounded-l-md last:rounded-r-md transition-all hover:opacity-90"
          :style="{
            width: `${(zone.duration / totalDuration) * 100}%`,
            backgroundColor: zone.color
          }"
        >
          <!-- Tooltip (On Hover) -->
          <div
            v-if="zone.duration > 0"
            class="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 bg-inverted text-inverted text-xs px-2 py-1 rounded opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap z-10 pointer-events-none"
          >
            {{ activityTypeLabel(zone.name) }}: {{ formatDuration(zone.duration) }} ({{
              Math.round((zone.duration / totalDuration) * 100)
            }}%)
          </div>
        </div>
      </div>

      <!-- Legend/Stats -->
      <div class="grid grid-cols-3 sm:grid-cols-7 gap-2 text-xs">
        <div
          v-for="zone in zones.filter((z) => z.duration > 0)"
          :key="zone.name"
          class="flex flex-col px-1 py-0.5"
        >
          <div class="flex items-center gap-1.5 mb-1">
            <div
              class="w-2 h-2 rounded-full flex-shrink-0"
              :style="{ backgroundColor: zone.color }"
            />
            <span class="font-medium text-muted">{{ activityTypeLabel(zone.name) }}</span>
          </div>
          <span class="font-semibold pl-3.5">{{ formatDuration(zone.duration) }}</span>
        </div>
      </div>
    </div>

    <div v-else class="text-center py-10 space-y-4">
      <p class="text-sm text-muted">{{ t('zone_week_empty') }}</p>
      <UTooltip v-if="canGenerate" :text="buttonTooltip">
        <UButton
          size="sm"
          color="neutral"
          variant="outline"
          icon="i-ph-sparkle-bold"
          :loading="loading"
          :disabled="isRestricted"
          @click="
            () => {
              void $emit('generate')
            }
          "
          >{{ t('zone_week_generate') }}</UButton
        >
      </UTooltip>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { sportFamily } from '#shared/sport-family'
  import { useEnumLabel } from '~/composables/useEnumLabel'
  import { useTranslate } from '@tolgee/vue'
  import { useZoneDistribution } from '~/composables/useZoneDistribution'
  import { formatCompactDuration } from '~/utils/duration'

  const { activityTypeLabel } = useEnumLabel()

  const { t } = useTranslate('activities')

  const props = withDefaults(
    defineProps<{
      workouts: any[]
      userFtp?: number
      canGenerate?: boolean
      loading?: boolean
      buttonTooltip?: string
      isRestricted?: boolean
    }>(),
    { userFtp: undefined, canGenerate: true, buttonTooltip: undefined }
  )

  const userStore = useUserStore()

  const emit = defineEmits(['generate'])

  const hasData = computed(() =>
    props.workouts?.some((w) => w.structuredWorkout || sportFamily(w.type) === 'Strength')
  )

  const zones = computed(() =>
    useZoneDistribution(props.workouts, {
      sportSettings: userStore.profile?.sportSettings,
      userFtp: props.userFtp
    })
  )

  const totalDuration = computed(() =>
    Math.max(
      zones.value.reduce((acc, z) => acc + z.duration, 0),
      1
    )
  )

  function formatDuration(seconds: number) {
    if (seconds === 0) return '0m'
    if (seconds < 60) return formatCompactDuration(seconds)
    const h = Math.floor(seconds / 3600)
    const m = Math.floor((seconds % 3600) / 60)
    if (h > 0) return `${h}h ${m}m`
    return `${m}m`
  }
</script>
