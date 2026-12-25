<template>
  <UModal v-model:open="isOpen" :title="name" :description="typeLabel">
    <template #body>
      <div v-if="milestone" class="space-y-4">
        <dl class="divide-y divide-default text-sm">
          <div
            v-for="row in rows"
            :key="row.label"
            class="flex items-baseline justify-between gap-4 py-2 first:pt-0 last:pb-0"
          >
            <dt class="text-muted">{{ row.label }}</dt>
            <dd class="text-right font-semibold tabular-nums text-highlighted">{{ row.value }}</dd>
          </div>
        </dl>
        <p v-if="milestone.description" class="text-sm leading-relaxed text-default">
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

  const { milestoneName, milestoneValue } = useMilestoneText()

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
      ? formatLocalizedDate(new Date(props.milestone.date), {
          month: 'long',
          day: 'numeric',
          year: 'numeric',
          timeZone: 'UTC'
        })
      : ''
  )

  const name = computed(() =>
    props.milestone ? milestoneName(props.milestone) : t.value('milestone_default_title')
  )

  const rows = computed(() => {
    const milestone = props.milestone
    if (!milestone) return []
    return [
      { label: t.value('milestone_new_value'), value: milestoneValue(milestone) },
      {
        label: t.value('milestone_previous'),
        value: milestone.oldValue == null ? '' : milestoneValue(milestone, milestone.oldValue)
      },
      { label: t.value('milestone_sport_profile'), value: milestone.sportProfileName },
      { label: t.value('milestone_priority'), value: priorityLabel.value },
      { label: t.value('milestone_date'), value: recordedDate.value }
    ].filter((row) => row.value)
  })
</script>
