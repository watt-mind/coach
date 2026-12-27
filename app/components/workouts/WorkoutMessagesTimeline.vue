<template>
  <UCard v-if="hasMessages">
    <template #header>
      <div class="flex items-center gap-2">
        <UIcon name="i-ph-chat-circle-dots-bold" class="w-5 h-5 text-primary" />
        <h3 class="text-base font-semibold text-highlighted">{{ t('messages_title') }}</h3>
      </div>
    </template>

    <div class="p-2">
      <UTimeline :items="timelineItems" class="px-2">
        <template #default="{ item }">
          <div class="flex items-start justify-between gap-3 group pb-4">
            <div class="flex-1 min-w-0">
              <div class="flex items-center gap-2 mb-1">
                <span
                  v-if="item.step"
                  class="text-xs font-semibold"
                  :style="{ color: item.stepColor }"
                >
                  {{ item.step.name }}
                </span>
                <div v-if="item.step" class="flex gap-1">
                  <UBadge
                    size="xs"
                    variant="soft"
                    color="neutral"
                    class="text-2xs px-1 py-0 capitalize"
                  >
                    {{ enumLabel(item.step.type) }}
                  </UBadge>
                  <UBadge
                    v-if="item.zone"
                    size="xs"
                    variant="soft"
                    :color="getZoneColor(item.zone)"
                    class="text-2xs px-1 py-0 capitalize"
                  >
                    {{ item.zone }}
                  </UBadge>
                </div>
              </div>

              <p class="text-sm text-highlighted leading-relaxed">"{{ item.description }}"</p>
            </div>

            <div class="text-right shrink-0">
              <span
                class="text-2xs tabular-nums font-semibold bg-elevated px-1.5 py-0.5 rounded text-toned"
              >
                {{ item.title }}
              </span>
            </div>
          </div>
        </template>
      </UTimeline>
    </div>
  </UCard>
</template>

<script setup lang="ts">
  import { useEnumLabel } from '~/composables/useEnumLabel'
  import { chartColors } from '~/utils/chart-colors'
  import { useTranslate } from '@tolgee/vue'
  import { estimateDistanceStepSeconds, isIntervalsImport } from '#shared/planned-step-distance'
  import { readPlannedSteps } from '#shared/planned-step-reading'
  import { expandWallRests } from '#shared/planned-wall-rests'
  import { findZoneIndex, getStepZones } from '~/utils/step-zones'
  import { flattenWorkoutSteps, getStepDuration } from '~/utils/workout-analytics'
  import { targetMidpoint, toThresholdShare } from '~/utils/workout-target-share'
  import { chartUserFtp, resolveWorkoutChartSportSettings } from '~/utils/workoutChartContext'

  const { enumLabel } = useEnumLabel()

  const { t } = useTranslate('workout')
  const props = defineProps<{
    workout: any // structuredWorkout JSON
    /** The planned workout it belongs to, for the sport and the captured thresholds. */
    plannedWorkout?: any
    sportSettings?: any
    userFtp?: number
  }>()

  const hasMessages = computed(() => props.workout?.messages?.length > 0)

  const context = computed(() => props.plannedWorkout ?? props.workout)
  const settings = computed(() =>
    resolveWorkoutChartSportSettings(context.value, props.sportSettings)
  )

  /** The steps as they are performed, read and timed as in the workout chart. */
  const steps = computed(() => {
    const thresholdPace = settings.value.thresholdPace
    const read = readPlannedSteps(expandWallRests(props.workout?.steps, { thresholdPace }), {
      isImport: isIntervalsImport(props.workout)
    })
    return flattenWorkoutSteps(read).map((step) => ({
      step,
      duration:
        getStepDuration(step) ||
        (Number(step.distance) > 0
          ? estimateDistanceStepSeconds(step, {
              refs: { thresholdPace },
              workoutType: context.value?.type
            })
          : 0)
    }))
  })

  const timelineItems = computed(() => {
    if (!props.workout?.messages || !props.workout?.steps) return []

    return [...props.workout.messages]
      .sort((a, b) => a.timestamp - b.timestamp)
      .map((msg) => {
        const step = getStepAt(msg.timestamp)
        return {
          ...msg,
          label: msg.text,
          description: msg.text,
          title: formatTime(msg.timestamp),
          step,
          stepColor: step ? getStepColor(step.type) : undefined,
          zone: step ? getPowerZone(step) : undefined,
          icon: 'i-ph-chat-text-bold'
        }
      })
  })

  function getStepAt(timestamp: number) {
    let elapsed = 0
    for (const { step, duration } of steps.value) {
      if (timestamp >= elapsed && timestamp < elapsed + duration) return step
      elapsed += duration
    }
    return null
  }

  /** The power zone of a step, or nothing where its target does not tell one. */
  function getPowerZone(step: any): string | undefined {
    const target = step.power
    if (!target || target.unresolved) return undefined
    const ftp = Number(settings.value.ftp || chartUserFtp(context.value, props.userFtp) || 0)
    const share = toThresholdShare(
      target,
      'power',
      { ...settings.value, ftp },
      settings.value.powerZones
    )
    if (typeof share.zone === 'number') return `Z${share.zone}`
    const middle = targetMidpoint(share)
    // Watts without an FTP say nothing about the zone.
    if (share.absolute || !(middle > 0)) return undefined
    const zones = getStepZones('power', settings.value, ftp)
    return zones[findZoneIndex(middle, zones)]?.name
  }

  function formatTime(seconds: number): string {
    const m = Math.floor(seconds / 60)
    const s = seconds % 60
    return `${m}:${s.toString().padStart(2, '0')}`
  }

  function getStepColor(type: string): string {
    const colors: Record<string, string> = {
      Warmup: chartColors.green, // green
      Active: chartColors.amber, // amber
      Rest: chartColors.indigo, // indigo
      Cooldown: chartColors.cyan // cyan
    }
    return colors[type] || chartColors.gray
  }

  function getZoneColor(
    zone?: string
  ): 'error' | 'primary' | 'secondary' | 'success' | 'info' | 'warning' | 'neutral' {
    const colors: Record<
      string,
      'error' | 'primary' | 'secondary' | 'success' | 'info' | 'warning' | 'neutral'
    > = {
      Z1: 'neutral',
      Z2: 'primary',
      Z3: 'success',
      Z4: 'warning',
      Z5: 'warning',
      Z6: 'error'
    }
    // Athletes can have more zones than these six: the ones above are as hard as the top one.
    return colors[zone || ''] || (zone ? 'error' : 'neutral')
  }
</script>
