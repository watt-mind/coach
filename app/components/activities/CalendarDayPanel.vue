<template>
  <USlideover v-model:open="open" :title="title" :description="summary">
    <template #actions>
      <UButton
        icon="i-ph-caret-left-bold"
        color="neutral"
        variant="ghost"
        class="ml-auto"
        :disabled="!hasPrevious"
        :aria-label="t('day_previous')"
        @click="$emit('step', -1)"
      />
      <UButton
        icon="i-ph-caret-right-bold"
        color="neutral"
        variant="ghost"
        :disabled="!hasNext"
        :aria-label="t('day_next')"
        @click="$emit('step', 1)"
      />
    </template>

    <template #body>
      <div v-if="day" class="space-y-6" data-testid="calendar-day-panel">
        <section v-if="workouts.length" class="space-y-3">
          <h3 class="text-sm font-semibold text-highlighted">{{ t('day_workouts') }}</h3>
          <CalendarRecordingError v-if="streamsError" @retry="$emit('retry-streams')" />
          <div
            v-for="activity in workouts"
            :key="activity.id"
            class="relative rounded-xl border border-default transition-colors hover:border-accented"
          >
            <button
              type="button"
              class="w-full rounded-xl p-3 text-left focus-visible:outline-2 focus-visible:outline-primary"
              @click="$emit('activity-click', activity)"
            >
              <span
                class="flex items-start gap-3"
                :class="menuItems(activity).length ? 'pr-8' : ''"
              >
                <UiSportIcon :type="activity.type" size="md" :planned="!isDone(activity)" />
                <span class="min-w-0 flex-1">
                  <span class="block break-words text-sm font-semibold text-highlighted">{{
                    activity.title
                  }}</span>
                  <span class="mt-0.5 block text-sm tabular-nums text-toned">{{
                    [startText(activity), durationText(activity), distanceText(activity)]
                      .concat(loadText(activity))
                      .filter(Boolean)
                      .join(' · ')
                  }}</span>
                  <span
                    class="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs font-medium"
                    :class="STATUS_CLASS[statusKey(activity)!]"
                  >
                    <UIcon v-if="isDone(activity)" name="i-ph-check-bold" class="size-3.5" />
                    {{ statusText(activity) }}
                    <span v-if="plannedText(activity)" class="font-normal text-muted">
                      {{ plannedText(activity) }}
                    </span>
                  </span>
                </span>
              </span>

              <MiniZoneChart
                v-if="activity.source === 'completed' && activity.hasStreams"
                :workout-id="activity.id"
                :auto-load="false"
                :stream-data="streams[activity.id]"
                :user-zones="zonesFor(activity)"
                class="mt-3 h-3!"
              />
              <MiniWorkoutChart
                v-else-if="
                  activity.source === 'planned' && hasStructuredWorkoutPreviewData(activity)
                "
                :workout="activity"
                :sport-settings="zonesFor(activity)"
                :preference="chartPreferenceFor(activity)"
                class="mt-3 h-10! w-full!"
              />
            </button>
            <UDropdownMenu
              v-if="menuItems(activity).length"
              :items="menuItems(activity)"
              :content="{ align: 'end' }"
            >
              <UButton
                icon="i-ph-dots-three-bold"
                color="neutral"
                variant="ghost"
                size="sm"
                class="absolute right-2 top-2"
                :loading="savingActivityId === activity.id"
                :aria-label="`${$t({ key: 'a11y_more', ns: 'common' })}: ${activity.title}`"
              />
            </UDropdownMenu>
          </div>
        </section>

        <p v-else class="text-sm text-muted">{{ t('day_no_workouts') }}</p>

        <div class="flex flex-wrap gap-2">
          <UButton
            v-if="!isFutureDay"
            color="neutral"
            variant="outline"
            icon="i-ph-plus-bold"
            @click="$emit('log-activity', day.date)"
          >
            {{ tWorkout('log_title') }}
          </UButton>
          <UButton
            color="neutral"
            variant="outline"
            icon="i-ph-stack-bold"
            @click="$emit('open-library')"
          >
            {{ t('day_add_from_library') }}
          </UButton>
        </div>

        <section v-if="remarks.length">
          <h3 class="mb-1 text-sm font-semibold text-highlighted">{{ t('day_highlights') }}</h3>
          <button
            v-for="remark in remarks"
            :key="remark.id"
            type="button"
            class="-mx-2 flex min-h-10 w-[calc(100%+1rem)] items-center gap-3 rounded-lg px-2 py-1.5 text-left text-sm text-default hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary"
            @click="$emit('activity-click', remark)"
          >
            <UIcon :name="REMARK_ICONS[remarkKind(remark)]!" class="size-4 shrink-0 text-muted" />
            <span class="min-w-0 flex-1 break-words">{{ milestoneTitle(remark) }}</span>
          </button>
        </section>

        <section v-if="recovery.length">
          <div class="mb-2 flex items-center justify-between gap-3">
            <h3 class="text-sm font-semibold text-highlighted">{{ t('day_recovery') }}</h3>
            <UButton
              color="primary"
              variant="link"
              size="sm"
              class="p-0"
              :aria-label="t('calendar_cell_view_wellness')"
              @click="$emit('wellness-click', day.date)"
            >
              {{ t('day_details') }}
            </UButton>
          </div>
          <dl class="grid grid-cols-3 gap-3 rounded-lg bg-muted p-3">
            <div v-for="item in recovery" :key="item.label">
              <dt class="text-xs font-medium text-muted">{{ item.label }}</dt>
              <dd class="mt-0.5 whitespace-nowrap font-semibold tabular-nums text-highlighted">
                {{ item.value }}
                <span class="text-xs font-normal text-muted">{{ item.unit }}</span>
              </dd>
            </div>
          </dl>
        </section>

        <section v-if="nutrition">
          <div class="mb-2 flex items-center justify-between gap-3">
            <h3 class="text-sm font-semibold text-highlighted">{{ t('day_nutrition') }}</h3>
            <UButton
              color="primary"
              variant="link"
              size="sm"
              class="p-0"
              :aria-label="
                nutrition.isEstimate
                  ? t('calendar_cell_view_estimate')
                  : t('calendar_cell_view_nutrition')
              "
              @click="$emit('nutrition-click', day.date)"
            >
              {{ t('day_details') }}
            </UButton>
          </div>
          <div class="rounded-lg bg-muted p-3">
            <div class="flex flex-wrap items-baseline justify-between gap-x-3">
              <span class="font-semibold tabular-nums text-highlighted"
                >{{ formatNumber(nutrition.isEstimate ? nutrition.goal : nutrition.eaten) }}
                <span class="text-xs font-normal text-muted">kcal</span></span
              >
              <span v-if="nutrition.goal" class="text-xs tabular-nums text-muted">{{
                nutrition.isEstimate
                  ? $t({ key: 'status_planned', ns: 'a11y' })
                  : t('week_of_planned', { value: `${formatNumber(nutrition.goal)} kcal` })
              }}</span>
            </div>
            <div
              v-if="nutrition.goal && !nutrition.isEstimate"
              class="mt-2 h-1.5 overflow-hidden rounded-full bg-accented"
            >
              <div
                class="h-full rounded-full"
                :class="nutritionBarClass"
                :style="{ width: `${Math.min(100, nutrition.share * 100)}%` }"
              />
            </div>
            <p v-if="fuelStateText" class="mt-2 text-xs text-muted">{{ fuelStateText }}</p>
          </div>
        </section>
      </div>
    </template>
  </USlideover>
</template>

<script setup lang="ts">
  import CalendarRecordingError from './CalendarRecordingError.vue'
  import { useTranslate } from '@tolgee/vue'
  import type { CalendarActivity } from '~/types/calendar'
  import MiniWorkoutChart from '~/components/workouts/MiniWorkoutChart.vue'
  import MiniZoneChart from '~/components/MiniZoneChart.vue'
  import {
    getDayFuelState,
    getDayNutrition,
    getDayWellness,
    getFuelStateKey,
    isCalendarMilestone
  } from '~/composables/useCalendarActivity'
  import { planResult } from '~/utils/plan-vs-done'
  import { hasStructuredWorkoutPreviewData } from '~/utils/structuredWorkout'

  /** Everything the calendar knows about one day. The month itself only shows the workouts. */
  const props = defineProps<{
    day: { date: Date; activities: CalendarActivity[] } | null
    hasPrevious: boolean
    hasNext: boolean
    nutritionEnabled: boolean
    streamsError?: boolean
    streams: Record<string, any>
    zonesFor: (activity: CalendarActivity) => any
    chartPreferenceFor: (activity: CalendarActivity) => 'hr' | 'power' | 'pace'
    savingActivityId?: string | null
  }>()

  const emit = defineEmits<{
    'retry-streams': []
    step: [direction: 1 | -1]
    'activity-click': [activity: CalendarActivity]
    'wellness-click': [date: Date]
    'nutrition-click': [date: Date]
    'merge-activity': [data: { source: CalendarActivity; target: CalendarActivity }]
    'save-to-library': [activity: CalendarActivity]
    'open-library': []
    'log-activity': [date: Date]
  }>()

  const open = defineModel<boolean>('open', { default: false })

  const REMARK_ICONS: Record<string, string> = {
    goal: 'i-ph-flag-bold',
    event: 'i-ph-flag-bold',
    note: 'i-ph-file-text-bold',
    threshold: 'i-ph-trend-up-bold',
    pb: 'i-ph-trophy-bold'
  }
  const STATUS_CLASS: Record<string, string> = {
    status_completed: 'text-success',
    status_missed: 'text-error',
    status_skipped: 'text-muted',
    status_planned: 'text-muted'
  }

  const { t } = useTranslate('activities')
  const { t: tWorkout } = useTranslate('workout')
  const { t: tStatus } = useTranslate('a11y')
  const { milestoneTitle } = useMilestoneText()
  const { formatLocalizedDate } = useLocalizedDate()
  const { formatDateUTC, getUserLocalDate } = useFormat()
  const { durationText, distanceText, loadText, startText, startSortKey, isDone, statusKey } =
    useCalendarActivity()

  const title = computed(() =>
    props.day
      ? formatLocalizedDate(props.day.date, {
          weekday: 'long',
          month: 'long',
          day: 'numeric',
          timeZone: 'UTC'
        })
      : ''
  )

  const todayKey = computed(() => formatDateUTC(getUserLocalDate(), 'yyyy-MM-dd'))
  const dayKey = computed(() => (props.day ? formatDateUTC(props.day.date, 'yyyy-MM-dd') : ''))
  /** What is done is logged; a day to come only has plans. */
  const isFutureDay = computed(() => dayKey.value > todayKey.value)

  const activities = computed(() => props.day?.activities || [])
  /** A coach's note is stored with the planned workouts and reads like any other note. */
  const remarkKind = (activity: CalendarActivity) =>
    activity.status === 'note' ? 'note' : activity.source
  const workouts = computed(() =>
    activities.value
      .filter((a) => a.type !== 'wellness' && remarkKind(a) !== 'note' && !isCalendarMilestone(a))
      .sort((a, b) => startSortKey(a).localeCompare(startSortKey(b)))
  )
  const remarks = computed(() =>
    Object.keys(REMARK_ICONS).flatMap((source) =>
      activities.value.filter((a) => remarkKind(a) === source)
    )
  )

  const summary = computed(() => {
    if (workouts.value.length < 2) return undefined
    return t.value('day_workout_count', { count: workouts.value.length })
  })

  /** Done with a plan says how it went against it, everything else just its status. */
  function statusText(activity: CalendarActivity) {
    const planned = activity.linkedPlannedWorkout
    const result =
      activity.source === 'completed' && planned
        ? planResult(
            { durationSec: planned.duration, tss: planned.tss },
            { ...activity, durationSec: activity.duration }
          )
        : null
    return result ? tWorkout.value(`result_${result}`) : tStatus.value(statusKey(activity)!)
  }

  function plannedText(activity: CalendarActivity) {
    const planned = activity.linkedPlannedWorkout
    if (activity.source !== 'completed' || !planned) return ''
    const target = {
      ...activity,
      duration: planned.duration,
      tss: planned.tss,
      trimp: undefined,
      hrLoad: undefined,
      trainingLoad: undefined
    } as CalendarActivity
    const value = [durationText(target), planned.tss ? `${Math.round(planned.tss)} TSS` : '']
      .filter(Boolean)
      .join(' · ')
    return value ? tWorkout.value('result_planned', { value }) : ''
  }

  const recovery = computed(() => {
    const wellness = getDayWellness(activities.value)
    if (!wellness) return []
    return [
      { label: 'HRV', value: wellness.hrv, unit: 'ms', digits: 0 },
      { label: t.value('day_resting_hr'), value: wellness.restingHr, unit: 'bpm', digits: 0 },
      { label: t.value('day_sleep'), value: wellness.hoursSlept, unit: 'h', digits: 1 }
    ]
      .filter((item) => item.value != null)
      .map((item) => ({ ...item, value: formatNumber(item.value!, item.digits) }))
  })

  const nutrition = computed(() => {
    const data = getDayNutrition(activities.value)
    const goal = data?.caloriesGoal || 0
    const eaten = data?.calories ?? 0
    // Logged food shows without a goal too.
    if (!props.nutritionEnabled || (!goal && !eaten)) return null
    return {
      goal,
      eaten,
      isEstimate: Boolean(goal && data?.isEstimate),
      share: goal ? eaten / goal : 0
    }
  })

  const fuelStateText = computed(() => {
    const key = getFuelStateKey(getDayFuelState(getDayNutrition(activities.value)))
    return key ? t.value(key) : ''
  })

  const nutritionBarClass = computed(() => {
    // A day that isn't over yet has no verdict.
    if (!props.day || dayKey.value >= todayKey.value) return 'bg-data-gray'
    const share = nutrition.value?.share ?? 0
    if (share >= 0.9 && share <= 1.1) return 'bg-data-green'
    if (share >= 0.8 && share <= 1.2) return 'bg-data-amber'
    return 'bg-data-red'
  })

  // Merging by dropping one workout on another has its counterpart here.
  function menuItems(activity: CalendarActivity) {
    const merge =
      activity.source === 'completed'
        ? workouts.value
            .filter((other) => other.source === 'completed' && other.id !== activity.id)
            .map((target) => ({
              label: t.value('calendar_cell_merge_into', { title: target.title }),
              icon: 'i-ph-git-merge-bold',
              onSelect: () => emit('merge-activity', { source: activity, target })
            }))
        : []
    return [
      {
        label:
          activity.source === 'planned'
            ? t.value('calendar_cell_save_planned')
            : t.value('calendar_cell_save_workout'),
        icon: 'i-ph-file-plus-bold',
        onSelect: () => emit('save-to-library', activity)
      },
      ...merge
    ]
  }
</script>
