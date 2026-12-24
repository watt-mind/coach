<template>
  <div
    class="min-h-[132px] rounded-xl border border-default bg-default p-3 transition"
    :class="[
      compact ? 'min-h-[100px] p-2.5' : '',
      isToday ? 'ring-2 ring-primary/50' : '',
      isDragTarget ? 'ring-2 ring-primary ring-inset' : ''
    ]"
    @dragover.prevent="$emit('dragover')"
    @drop.prevent="$emit('drop', $event)"
  >
    <div class="flex items-start justify-between gap-2">
      <div>
        <div class="text-xs font-medium text-muted">
          {{ formatLocalizedDate(date, { weekday: compact ? 'short' : 'long', timeZone: 'UTC' }) }}
        </div>
        <div class="text-lg font-semibold text-highlighted">
          {{
            compact
              ? formatDateUTC(date, 'd')
              : formatLocalizedDate(date, { month: 'short', day: 'numeric', timeZone: 'UTC' })
          }}
        </div>
      </div>
      <UBadge
        v-if="readinessScore != null"
        size="xs"
        :color="readinessScore >= 80 ? 'success' : readinessScore >= 60 ? 'primary' : 'warning'"
        variant="subtle"
        class="font-semibold"
      >
        {{ Math.round(readinessScore) }}%
      </UBadge>
    </div>

    <div
      v-if="readinessScore != null || daySummary"
      class="mt-2 flex items-center gap-2 text-xs font-medium text-muted"
    >
      <span v-if="readinessScore != null">{{
        t('calendar_day_ready', { level: readinessLabel })
      }}</span>
      <span v-if="daySummary" class="opacity-50">•</span>
      <span v-if="daySummary">{{ daySummary.plannedCount }}/{{ daySummary.completedCount }}</span>
    </div>

    <div class="mt-3 space-y-2">
      <div
        v-for="activity in visibleActivities"
        :key="activity.id"
        data-mouse-shortcut
        class="group relative w-full cursor-pointer rounded-xl border px-2 py-1.5 text-left text-xs transition hover:bg-default"
        :class="activityClass(activity)"
        :draggable="activity.source === 'planned'"
        @click="
          () => {
            void $emit('activity-click', activity)
          }
        "
        @dragstart="onActivityDragStart($event, activity)"
      >
        <div
          v-if="activity.source === 'planned' && copyTargets?.length"
          data-mouse-extra
          class="absolute right-1.5 top-1.5 z-10 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100"
        >
          <UDropdownMenu :items="copyItems(activity)" :content="{ align: 'end' }">
            <UButton
              size="xs"
              color="neutral"
              variant="ghost"
              icon="i-ph-copy-bold"
              class="h-6 w-6 p-0"
              :aria-label="`${t('calendar_day_copy_to')}: ${activity.title}`"
              :title="t('calendar_day_copy_to')"
              @click.stop
            />
          </UDropdownMenu>
        </div>

        <div
          v-if="activity.source === 'completed' && activity.id"
          data-mouse-extra
          class="absolute right-1.5 top-1.5 z-10 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100"
        >
          <UButton
            size="xs"
            color="neutral"
            variant="ghost"
            icon="i-ph-git-diff-bold"
            class="h-6 w-6 p-0"
            :title="t('calendar_day_compare')"
            @click.stop="$emit('compare-activity', activity)"
          />
        </div>

        <div class="flex items-start gap-2">
          <div
            class="mt-1 h-2 w-2 shrink-0 rounded-full"
            :class="activityDotClass(activity)"
            role="img"
            :aria-label="activityStatusText(activity)"
          />
          <div class="min-w-0 flex-1">
            <!-- Not a <button>: Firefox doesn't start a drag on one. -->
            <div v-press class="max-w-full truncate font-semibold">
              {{ activity.title }}
            </div>
            <div class="mt-0.5 flex items-center gap-1 text-2xs text-muted">
              <span>{{ activityTypeLabel(activity.type) || t('preview_workout_fallback') }}</span>
              <span v-if="activity.tss || activity.plannedTss" class="opacity-50">•</span>
              <span v-if="activity.tss || activity.plannedTss"
                >{{ Math.round(activity.tss || activity.plannedTss || 0) }} TSS</span
              >
            </div>

            <div
              v-if="activity.source === 'completed' && activity.plannedWorkoutId"
              class="mt-1 inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary"
            >
              <UIcon name="i-ph-calendar-blank-bold" class="h-3 w-3" />
              {{ t('calendar_day_matched') }}
            </div>

            <div
              v-else-if="activity.source === 'planned' && activity.status === 'completed_plan'"
              class="mt-1 inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary"
            >
              <UIcon name="i-ph-check-circle-bold" class="h-3 w-3" />
              {{ t('compliance_completed') }}
            </div>

            <div
              v-if="activity.linkedPlannedWorkout"
              class="mt-1 text-2xs font-medium text-primary"
            >
              {{ activity.linkedPlannedWorkout.title }}
            </div>
          </div>
        </div>
      </div>

      <div
        v-if="hiddenCount > 0"
        class="rounded-xl border border-dashed border-default px-2 py-1 text-xs font-medium text-muted"
      >
        {{ t('calendar_day_more', { count: hiddenCount }) }}
      </div>

      <div
        v-if="!visibleActivities.length"
        class="rounded-xl border border-dashed border-default px-2 py-3 text-center text-xs font-semibold text-dimmed"
      >
        {{ t('calendar_day_empty') }}
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useEnumLabel } from '~/composables/useEnumLabel'

  import { useTranslate } from '@tolgee/vue'
  import type { CalendarActivity } from '~/types/calendar'

  const { activityTypeLabel } = useEnumLabel()

  const props = defineProps<{
    athleteId: string
    date: Date
    activities: CalendarActivity[]
    readinessScore?: number | null
    daySummary?: any
    compact?: boolean
    isToday?: boolean
    isDragTarget?: boolean
    copyTargets?: Array<{ label: string; value: string }>
  }>()

  const emit = defineEmits<{
    dragover: []
    drop: [event: DragEvent]
    'activity-click': [activity: CalendarActivity]
    'compare-activity': [activity: CalendarActivity]
    'copy-activity': [athleteId: string, activity: CalendarActivity]
  }>()

  const { formatDateUTC } = useFormat()
  const { formatLocalizedDate } = useLocalizedDate()
  const { t } = useTranslate('coaching')

  const visibleActivities = computed(() => props.activities.slice(0, props.compact ? 3 : 6))
  const hiddenCount = computed(() =>
    Math.max(0, props.activities.length - visibleActivities.value.length)
  )
  const readinessLabel = computed(() => {
    const score = props.readinessScore
    if (score == null) return '--'
    if (score >= 80) return t.value('status_readiness_high')
    if (score >= 60) return t.value('status_readiness_moderate')
    return t.value('status_readiness_low')
  })

  function copyItems(activity: CalendarActivity) {
    return (props.copyTargets || []).map((target) => ({
      label: target.label,
      onSelect: () => emit('copy-activity', target.value, activity)
    }))
  }

  function activityClass(activity: CalendarActivity) {
    if (
      (activity.source === 'completed' && activity.plannedWorkoutId) ||
      (activity.source === 'planned' && activity.status === 'completed_plan')
    ) {
      return 'border-default bg-elevated'
    }
    if (activity.source === 'planned') {
      return activity.status === 'missed'
        ? 'border-error/25 bg-error/10'
        : 'border-warning/25 bg-warning/10'
    }
    if (activity.source === 'completed') {
      return 'border-success/25 bg-success/10'
    }
    return 'border-default bg-muted'
  }

  function activityStatusText(activity: CalendarActivity) {
    if (
      (activity.source === 'completed' && activity.plannedWorkoutId) ||
      (activity.source === 'planned' && activity.status === 'completed_plan')
    ) {
      return t.value('compliance_completed_as_planned')
    }
    if (activity.source === 'planned') {
      return activity.status === 'missed'
        ? t.value('compliance_missed_workout')
        : t.value('compliance_planned_workout')
    }
    return t.value('compliance_completed')
  }

  function activityDotClass(activity: CalendarActivity) {
    if (
      (activity.source === 'completed' && activity.plannedWorkoutId) ||
      (activity.source === 'planned' && activity.status === 'completed_plan')
    ) {
      return 'bg-data-blue'
    }
    if (activity.source === 'planned') {
      return activity.status === 'missed' ? 'bg-error' : 'bg-warning'
    }
    if (activity.source === 'completed') {
      return 'bg-success'
    }
    return 'bg-accented'
  }

  function onActivityDragStart(event: DragEvent, activity: CalendarActivity) {
    if (activity.source !== 'planned') return
    event.dataTransfer?.setData(
      'application/json',
      JSON.stringify({
        type: 'planned-workout',
        athleteId: props.athleteId,
        workoutId: activity.id
      })
    )
  }
</script>
