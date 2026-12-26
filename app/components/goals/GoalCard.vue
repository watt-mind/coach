<template>
  <UCard
    data-mouse-shortcut
    class="cursor-pointer hover:bg-muted transition-colors group"
    :ui="mobileListCardUi"
    @click="
      () => {
        void emit('edit', goal)
      }
    "
  >
    <div class="flex items-start justify-between">
      <div class="flex items-start gap-3">
        <div
          class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-toned"
        >
          <UIcon :name="typeIcon" class="w-5 h-5" />
        </div>
        <div>
          <h2
            class="text-base font-semibold text-highlighted group-hover:text-primary transition-colors"
          >
            <button type="button" class="text-left" @click.stop="emit('edit', goal)">
              {{ goal.title }}
            </button>
          </h2>
          <p class="text-xs text-muted mt-0.5">{{ typeLabel }}</p>

          <div class="mt-3 flex flex-wrap gap-2">
            <UBadge v-if="goal.priority" :color="priorityColor" variant="subtle" size="xs">
              {{ priorityLabel }}
            </UBadge>
            <UBadge v-if="dueDate" color="neutral" variant="subtle" size="xs">
              {{ t('card_due', { date: dueDate }) }}
            </UBadge>
            <UBadge v-if="effectiveEventDate" color="neutral" variant="subtle" size="xs">
              {{ t('card_event_date', { date: formatDay(effectiveEventDate) }) }}
            </UBadge>
          </div>
        </div>
      </div>

      <UDropdownMenu :items="actions">
        <UButton
          :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
          color="neutral"
          variant="ghost"
          icon="i-ph-dots-three-bold"
          size="xs"
          @click.stop
        />
      </UDropdownMenu>
    </div>

    <div v-if="hasDetails" class="mt-4 space-y-3">
      <div v-if="progress" class="space-y-2">
        <p class="text-xs font-medium text-default tabular-nums">{{ progress.text }}</p>
        <UProgress
          v-if="progress.percent !== null"
          :aria-label="goal.title"
          :model-value="progress.percent"
          size="sm"
          color="primary"
        />
      </div>

      <div v-if="goal.type === 'EVENT'" class="text-xs font-medium space-y-3">
        <template v-if="goal.events && goal.events.length > 0">
          <div
            v-for="event in sortedEvents"
            :key="event.id"
            class="flex justify-between items-center py-1 border-b border-default last:border-0"
          >
            <div class="flex items-center gap-2">
              <UIcon name="i-ph-calendar-blank-bold" class="w-3.5 h-3.5 text-dimmed" />
              <span class="text-default">{{ event.title }}</span>
            </div>
            <div v-if="daysUntil(event.date) > 0 && !isRunning(event)" class="text-muted">
              {{ t('card_days_left', { count: daysUntil(event.date) }) }}
            </div>
            <div v-else-if="isRunning(event)" class="text-warning">
              {{ t('card_running') }}
            </div>
            <div v-else-if="daysUntil(event.date) === 0" class="text-warning">
              {{ tDashboard('athlete_profile_date_today_title') }}
            </div>
            <div v-else class="text-success flex items-center gap-1">
              <UIcon name="i-ph-check-bold" class="w-3 h-3" />
              {{ t('card_done') }}
            </div>
          </div>
        </template>
        <div v-else-if="effectiveEventDate">
          <p v-if="daysUntil(effectiveEventDate) > 0" class="text-toned">
            {{ t('card_days_until_event', { count: daysUntil(effectiveEventDate) }) }}
          </p>
          <p v-else-if="daysUntil(effectiveEventDate) === 0" class="text-toned">
            {{ tDashboard('athlete_profile_date_today_title') }}
          </p>
          <p v-else class="text-success flex items-center gap-1">
            <UIcon name="i-ph-check-circle-bold" class="w-4 h-4" />
            {{ t('card_event_completed') }}
          </p>
        </div>
      </div>

      <div v-else-if="goal.description" class="text-sm text-toned leading-relaxed">
        {{ goal.description }}
      </div>
    </div>
  </UCard>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { calendarDaysBetween, isMultiDayEventRunning } from '#shared/event-dates'
  import { getGoalLiveMetric, getWeeklyMetric, isActiveGoal } from '#shared/goal-current-value'
  import { getGoalProgress } from '#shared/goal-progress'
  import { mobileListCardUi } from '~/utils/mobile-surface-ui'
  import { currentDateLocale } from '~/utils/date-locale'
  import { LBS_TO_KG } from '~/utils/metrics'

  const { formatDateUTC, timezone } = useFormat()
  const { today } = useLocalDay()
  const { t } = useTranslate('goals')
  const { t: tDashboard } = useTranslate('dashboard')
  const userStore = useUserStore()
  const { formatLocalizedDate } = useLocalizedDate()

  // `date` is a calendar day or UTC midnight.
  const formatDay = (date: string) =>
    formatLocalizedDate(date, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
  const formatStoredDate = (date: string) =>
    formatDay(formatStoredDay(date, timezone.value, 'yyyy-MM-dd'))

  const props = defineProps<{
    goal: any
  }>()

  const emit = defineEmits(['delete', 'edit'])

  const typeIcon = computed(() => {
    switch (props.goal.type) {
      case 'BODY_COMPOSITION':
        return 'i-ph-scales-bold'
      case 'EVENT':
        return 'i-ph-calendar-blank-bold'
      case 'PERFORMANCE':
        return 'i-ph-trend-up-bold'
      case 'CONSISTENCY':
        return 'i-ph-arrows-clockwise-bold'
      default:
        return 'i-ph-trophy-bold'
    }
  })

  const typeLabel = computed(() => {
    switch (props.goal.type) {
      case 'BODY_COMPOSITION':
        return t.value('type_body_composition')
      case 'EVENT':
        return t.value('type_event')
      case 'PERFORMANCE':
        return t.value('type_performance')
      case 'CONSISTENCY':
        return t.value('type_consistency')
      default:
        return t.value('type_goal')
    }
  })

  const priorityColor = computed(() => {
    switch (props.goal.priority) {
      case 'HIGH':
        return 'warning'
      default:
        return 'neutral'
    }
  })

  const priorityLabel = computed(() => {
    const { priority } = props.goal
    if (['HIGH', 'MEDIUM', 'LOW'].includes(priority)) {
      return t.value(`card_priority_${priority.toLowerCase()}`)
    }
    return t.value('card_priority_other', {
      priority: priority.charAt(0) + priority.slice(1).toLowerCase()
    })
  })

  // As YYYY-MM-DD. Unlike the goal's own dates, linked events carry their local time read as UTC.
  const effectiveEventDate = computed(() => {
    if (props.goal.eventDate) {
      return formatStoredDay(props.goal.eventDate, timezone.value, 'yyyy-MM-dd')
    }
    if (props.goal.events && props.goal.events.length > 0) {
      // Find the latest event date (assuming main event is last)
      const dates = props.goal.events.map((e: any) => new Date(e.date).getTime())
      return new Date(Math.max(...dates)).toISOString().slice(0, 10)
    }
    return null
  })

  // Left out when the event badge already names the same day.
  const dueDate = computed(() => {
    if (!props.goal.targetDate) return null
    const due = formatStoredDate(props.goal.targetDate)
    const event = effectiveEventDate.value
    return event && formatDay(event) === due ? null : due
  })

  // Weights are stored in kilograms.
  const progress = computed(() => {
    const { startValue, currentValue, targetValue } = props.goal
    const formatNumber = (value: number) =>
      value.toLocaleString(currentDateLocale().code, { maximumFractionDigits: 1 })

    const weeklyMetric = getWeeklyMetric(props.goal)
    if (weeklyMetric) {
      // One week says nothing about a goal that has ended.
      if (currentValue == null || !targetValue || !isActiveGoal(props.goal)) return null
      return {
        text: t.value('card_progress_week', {
          unit: weeklyMetric === 'tss' ? 'TSS' : t.value(`metric_${weeklyMetric}`),
          current: formatNumber(currentValue),
          target: formatNumber(targetValue)
        }),
        percent: getGoalProgress(props.goal)
      }
    }

    // Of the others, the server keeps only weight and FTP current; the rest are those of day one.
    const liveMetric = getGoalLiveMetric(props.goal)
    if (!liveMetric) return null
    const isWeight = liveMetric === 'weight'
    if (currentValue == null || targetValue == null || startValue === targetValue) return null

    const factor = isWeight && userStore.profile?.weightUnits === 'Pounds' ? 1 / LBS_TO_KG : 1
    const unit = isWeight ? userStore.weightUnitLabel : 'W'
    const format = (value: number) => `${formatNumber(value * factor)} ${unit}`.trim()

    return {
      text: t.value('card_progress', {
        current: format(currentValue),
        target: format(targetValue)
      }),
      percent: getGoalProgress(props.goal)
    }
  })

  const isRunning = (event: any) => isMultiDayEventRunning(event, today.value)

  const sortedEvents = computed(() => {
    if (!props.goal.events) return []
    return [...props.goal.events].sort(
      (a: any, b: any) => new Date(a.date).getTime() - new Date(b.date).getTime()
    )
  })

  // A goal without progress, races or a description ends after its badges.
  const hasDetails = computed(() => {
    const { goal } = props
    if (progress.value) return true
    if (goal.type === 'EVENT') return Boolean(goal.events?.length || effectiveEventDate.value)
    return Boolean(goal.description)
  })

  const actions = computed(() => [
    [
      {
        label: t.value('card_edit'),
        icon: 'i-ph-pencil-simple-bold',
        onSelect: () => emit('edit', props.goal)
      },
      {
        label: t.value('card_delete'),
        icon: 'i-ph-trash-bold',
        onSelect: () => emit('delete', props.goal.id)
      }
    ]
  ])

  function daysUntil(dateString: string) {
    if (!dateString) return 0
    return calendarDaysBetween(today.value, formatDateUTC(dateString, 'yyyy-MM-dd'))
  }
</script>
