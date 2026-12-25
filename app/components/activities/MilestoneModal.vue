<template>
  <UModal v-model:open="isOpen" :title="title" :description="typeLabel">
    <template #body>
      <div v-if="milestone" class="space-y-4">
        <div v-if="value" class="flex items-baseline gap-3">
          <span class="text-3xl font-semibold tabular-nums text-highlighted">{{ value }}</span>
          <span v-if="previousValue" class="text-sm tabular-nums text-muted">
            {{ t('milestone_previous') }}: {{ previousValue }}
          </span>
        </div>

        <dl class="space-y-2 text-sm">
          <div class="flex justify-between gap-4">
            <dt class="text-muted">{{ t('milestone_date') }}</dt>
            <dd class="text-highlighted">{{ recordedDate }}</dd>
          </div>
          <div v-if="milestone.priority" class="flex justify-between gap-4">
            <dt class="text-muted">{{ t('milestone_priority') }}</dt>
            <dd class="text-highlighted">{{ priorityLabel }}</dd>
          </div>
        </dl>

        <p v-if="milestone.description" class="text-base whitespace-pre-wrap">
          {{ milestone.description }}
        </p>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  import type { CalendarActivity } from '~/types/calendar'

  const { t } = useTranslate('activities')
  const { formatLocalizedDate } = useLocalizedDate()

  const props = defineProps<{
    milestone: CalendarActivity | null
  }>()

  const isOpen = defineModel<boolean>('open', { default: false })

  const { milestoneLabel, milestoneValue } = useMilestoneText()

  const title = computed(() => {
    if (!props.milestone) return t.value('milestone_default_title')
    return milestoneLabel(props.milestone) || props.milestone.title
  })
  const value = computed(() =>
    props.milestone ? milestoneValue(props.milestone, props.milestone.value) : ''
  )
  const previousValue = computed(() =>
    props.milestone ? milestoneValue(props.milestone, props.milestone.oldValue) : ''
  )

  const typeLabel = computed(() => {
    if (!props.milestone) return t.value('milestone_default_title')
    switch (props.milestone.source) {
      case 'goal':
        return t.value('milestone_type_goal')
      case 'threshold':
        return t.value('milestone_type_threshold')
      case 'pb':
        return t.value('milestone_type_pb')
      default:
        return t.value('milestone_default_title')
    }
  })

  const priorityLabel = computed(() => {
    const priority = props.milestone?.priority
    const keys: Record<string, string> = {
      HIGH: 'milestone_priority_high',
      MEDIUM: 'milestone_priority_medium',
      LOW: 'milestone_priority_low'
    }
    return priority && keys[priority] ? t.value(keys[priority]) : priority
  })

  const recordedDate = computed(() =>
    props.milestone
      ? formatLocalizedDate(props.milestone.date, {
          month: 'long',
          day: 'numeric',
          year: 'numeric',
          timeZone: 'UTC'
        })
      : ''
  )
</script>
