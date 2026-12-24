<template>
  <UCard
    class="cursor-pointer hover:bg-muted/50 transition-colors group"
    :ui="mobileListCardUi"
    @click="
      () => {
        void emit('edit', goal)
      }
    "
  >
    <div class="flex items-start justify-between">
      <div class="flex items-start gap-3">
        <div class="p-2 rounded-lg ring-1 ring-inset" :class="typeColorClasses">
          <UIcon :name="typeIcon" class="w-5 h-5" />
        </div>
        <div>
          <h3
            class="text-base font-semibold text-highlighted group-hover:text-primary transition-colors"
          >
            {{ goal.title }}
          </h3>
          <p class="text-xs text-muted mt-0.5">{{ typeLabel }}</p>

          <div class="mt-3 flex flex-wrap gap-2">
            <UBadge v-if="goal.priority" :color="priorityColor" variant="subtle" size="xs">
              {{ priorityLabel }}
            </UBadge>
            <UBadge v-if="goal.targetDate" color="neutral" variant="subtle" size="xs">
              {{ t('card_due', { date: formatStoredDate(goal.targetDate) }) }}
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
          icon="i-heroicons-ellipsis-vertical"
          size="xs"
          @click.stop
        />
      </UDropdownMenu>
    </div>

    <div class="mt-6">
      <div v-if="goal.metric === 'weight_kg'" class="space-y-2">
        <div class="flex justify-between text-xs font-medium">
          <span class="text-default">{{ goal.currentValue }}kg</span>
          <span class="text-muted">{{ t('card_target_weight', { value: goal.targetValue }) }}</span>
        </div>
        <UProgress
          :model-value="calculateGoalProgress(goal.startValue, goal.currentValue, goal.targetValue)"
          size="sm"
          color="primary"
        />
      </div>

      <div v-else-if="goal.type === 'EVENT'" class="text-xs font-medium space-y-3">
        <template v-if="goal.events && goal.events.length > 0">
          <div
            v-for="event in sortedEvents"
            :key="event.id"
            class="flex justify-between items-center py-1 border-b border-default last:border-0"
          >
            <div class="flex items-center gap-2">
              <UIcon name="i-heroicons-calendar" class="w-3.5 h-3.5 text-dimmed" />
              <span class="text-default">{{ event.title }}</span>
            </div>
            <div v-if="daysUntil(event.date) > 0 && !isRunning(event)" class="text-muted">
              {{ t('card_days_left', { count: daysUntil(event.date) }) }}
            </div>
            <div v-else-if="isRunning(event)" class="text-amber-600 dark:text-amber-400">
              {{ t('card_running') }}
            </div>
            <div v-else class="text-green-600 dark:text-green-400 flex items-center gap-1">
              <UIcon name="i-heroicons-check" class="w-3 h-3" />
              {{ t('card_done') }}
            </div>
          </div>
        </template>
        <div v-else-if="effectiveEventDate">
          <p v-if="daysUntil(effectiveEventDate) > 0" class="text-toned">
            {{ t('card_days_until_event', { count: daysUntil(effectiveEventDate) }) }}
          </p>
          <p v-else class="text-green-600 dark:text-green-400 flex items-center gap-1">
            <UIcon name="i-heroicons-check-circle" class="w-4 h-4" />
            {{ t('card_event_completed') }}
          </p>
        </div>
      </div>

      <div v-else class="text-sm text-toned leading-relaxed">
        {{ goal.description }}
      </div>
    </div>
  </UCard>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { isMultiDayEventRunning } from '#shared/event-dates'
  import { mobileListCardUi } from '~/utils/mobile-surface-ui'

  const { formatDateUTC, getUserLocalDate, timezone } = useFormat()
  const { t } = useTranslate('goals')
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
        return 'i-heroicons-scale'
      case 'EVENT':
        return 'i-heroicons-calendar'
      case 'PERFORMANCE':
        return 'i-heroicons-bolt'
      case 'CONSISTENCY':
        return 'i-heroicons-arrow-path'
      default:
        return 'i-heroicons-trophy'
    }
  })

  const typeColorClasses = computed(() => {
    switch (props.goal.type) {
      case 'BODY_COMPOSITION':
        return 'bg-blue-50 text-blue-600 ring-blue-500/10 dark:bg-blue-900/20 dark:text-blue-400 dark:ring-blue-400/20'
      case 'EVENT':
        return 'bg-purple-50 text-purple-600 ring-purple-500/10 dark:bg-purple-900/20 dark:text-purple-400 dark:ring-purple-400/20'
      case 'PERFORMANCE':
        return 'bg-amber-50 text-amber-600 ring-amber-500/10 dark:bg-amber-900/20 dark:text-amber-400 dark:ring-amber-400/20'
      case 'CONSISTENCY':
        return 'bg-green-50 text-green-600 ring-green-500/10 dark:bg-green-900/20 dark:text-green-400 dark:ring-green-400/20'
      default:
        return 'bg-muted text-toned ring-gray-500/10 dark:ring-gray-700'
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
        return 'error'
      case 'MEDIUM':
        return 'warning'
      case 'LOW':
        return 'success'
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

  const isRunning = (event: any) =>
    isMultiDayEventRunning(event, getUserLocalDate().toISOString().slice(0, 10))

  const sortedEvents = computed(() => {
    if (!props.goal.events) return []
    return [...props.goal.events].sort(
      (a: any, b: any) => new Date(a.date).getTime() - new Date(b.date).getTime()
    )
  })

  const actions = computed(() => [
    [
      {
        label: t.value('card_edit'),
        icon: 'i-heroicons-pencil',
        onSelect: () => emit('edit', props.goal)
      },
      {
        label: t.value('card_delete'),
        icon: 'i-heroicons-trash',
        onSelect: () => emit('delete', props.goal.id)
      }
    ]
  ])

  function daysUntil(dateString: string) {
    if (!dateString) return 0
    const today = getUserLocalDate()
    const target = new Date(formatDateUTC(dateString, 'yyyy-MM-dd'))
    // Both are UTC midnight
    const diffTime = target.getTime() - today.getTime()
    return Math.round(diffTime / (1000 * 60 * 60 * 24))
  }
</script>
