<template>
  <UModal
    v-model:open="open"
    :title="plan?.name || t('page_title')"
    fullscreen
    :description="t('overview_description')"
  >
    <template #body>
      <div v-if="loading" class="flex items-center justify-center py-12">
        <div class="text-center">
          <div
            aria-hidden="true"
            class="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-primary"
          />
          <p class="mt-4 text-sm text-toned">{{ t('overview_loading') }}</p>
        </div>
      </div>

      <div v-else-if="plan" class="space-y-6">
        <!-- Header Info -->
        <div class="bg-muted rounded-lg p-4">
          <div class="flex flex-wrap gap-3 text-sm text-toned">
            <div v-if="plan.goal?.title" class="flex items-center gap-1">
              <UIcon name="i-ph-trophy-bold" class="w-4 h-4 text-warning" />
              {{ t('overview_goal', { title: plan.goal.title }) }}
            </div>
            <div v-if="plan.startDate && !plan.isTemplate" class="flex items-center gap-1">
              <UIcon name="i-ph-calendar-blank-bold" class="w-4 h-4" />
              {{ t('overview_starts', { date: formatDate(plan.startDate) }) }}
            </div>
            <div v-if="plan.blocks?.length" class="flex items-center gap-1">
              <UIcon name="i-ph-squares-four-bold" class="w-4 h-4" />
              {{ t('overview_blocks', { count: plan.blocks.length }) }}
            </div>
          </div>
          <p v-if="plan.description" class="mt-3 text-sm text-default whitespace-pre-wrap">
            {{ plan.description }}
          </p>
        </div>

        <!-- Blocks and Weeks -->
        <div v-for="block in plan.blocks" :key="block.id" class="space-y-4">
          <div class="flex items-center justify-between">
            <h2 class="text-lg font-semibold text-highlighted">
              {{ block.name }}
            </h2>
            <UBadge color="neutral" variant="soft">{{
              t('wizard_block_weeks', { count: block.weeks?.length || 0 })
            }}</UBadge>
          </div>

          <div class="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            <div
              v-for="week in block.weeks"
              :key="week.id"
              class="bg-default rounded-lg border border-default overflow-hidden flex flex-col"
            >
              <div
                class="px-4 py-3 bg-muted border-b border-default flex justify-between items-center"
              >
                <h3 class="text-base font-semibold text-highlighted">
                  {{ t('dashboard_week_number', { number: week.weekNumber }) }}
                </h3>
                <span v-if="!plan.isTemplate" class="text-xs text-muted">
                  {{ formatDateRange(week.startDate, week.endDate) }}
                </span>
              </div>

              <div class="p-4 flex-1 divide-y divide-default">
                <div v-if="shownFocus(week)" class="text-sm text-toned mb-2">
                  {{ t('wizard_block_focus', { focus: formatFocus(shownFocus(week)!) }) }}
                </div>

                <div v-if="week.workouts?.length === 0" class="text-sm text-muted text-center py-4">
                  {{ t('overview_no_workouts') }}
                </div>

                <div
                  v-for="workout in week.workouts"
                  :key="workout.id"
                  class="block py-3 first:pt-0 last:pb-0"
                >
                  <div class="flex items-center justify-between gap-4">
                    <div class="flex-1 min-w-0">
                      <div class="flex justify-between items-start mb-1">
                        <div class="flex items-center gap-2 min-w-0">
                          <span class="text-sm font-medium text-highlighted line-clamp-1">{{
                            workout.title
                          }}</span>
                          <UTooltip
                            v-if="
                              workout.completionStatus === 'COMPLETED' ||
                              (workout.completedWorkouts && workout.completedWorkouts.length > 0)
                            "
                            :text="t('overview_completed')"
                          >
                            <UIcon
                              name="i-ph-check-circle-bold"
                              class="w-4 h-4 text-success shrink-0"
                            />
                          </UTooltip>
                          <UTooltip
                            v-else-if="workout.completionStatus === 'MISSED'"
                            :text="t('overview_missed')"
                          >
                            <UIcon name="i-ph-x-circle-bold" class="w-4 h-4 text-error shrink-0" />
                          </UTooltip>
                          <span
                            v-if="
                              workout.completionStatus === 'COMPLETED' ||
                              (workout.completedWorkouts && workout.completedWorkouts.length > 0)
                            "
                            class="sr-only"
                          >
                            {{ t('overview_completed') }}
                          </span>
                          <span v-else-if="workout.completionStatus === 'MISSED'" class="sr-only">
                            {{ t('overview_missed') }}
                          </span>
                        </div>
                      </div>
                      <div class="flex items-center gap-3 text-xs text-muted">
                        <span class="flex items-center gap-1">
                          <UIcon name="i-ph-calendar-blank-bold" class="w-3 h-3" />
                          {{ formatDay(workout.date) }}
                        </span>
                        <span v-if="workout.durationSec" class="flex items-center gap-1">
                          <UIcon name="i-ph-clock-bold" class="w-3 h-3" />
                          {{ formatDuration(workout.durationSec) }}
                        </span>
                        <span v-if="workout.tss" class="flex items-center gap-1">
                          <UIcon name="i-ph-gauge-bold" class="w-3 h-3" />
                          {{ Math.round(workout.tss) }} TSS
                        </span>
                      </div>
                    </div>

                    <div v-if="workout.structuredWorkout" class="shrink-0">
                      <MiniWorkoutChart :workout="workout" class="w-20 h-10 opacity-75" />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex justify-end w-full">
        <slot name="footer-actions">
          <UButton
            :label="t('page_close')"
            color="neutral"
            variant="outline"
            @click="
              () => {
                open = false
              }
            "
          />
        </slot>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import MiniWorkoutChart from '~/components/workouts/MiniWorkoutChart.vue'
  import { TRAINING_BLOCK_FOCUSES } from '~/utils/training-constants'
  import { weekFocus } from '~/utils/week-focus'

  const { t } = useTranslate('plans')

  const { formatDuration } = useFormat()
  const { formatLocalizedDate } = useLocalizedDate()

  const props = defineProps<{
    plan: any
    loading?: boolean
  }>()

  const open = defineModel<boolean>('open', { required: true })

  function formatDate(d: string | Date) {
    if (!d) return ''
    return formatLocalizedDate(d, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC'
    })
  }

  function formatDay(d: string | Date) {
    if (!d) return ''
    return formatLocalizedDate(d, { weekday: 'short', timeZone: 'UTC' })
  }

  function formatDateRange(start: string | Date, end: string | Date) {
    if (!start || !end) return ''
    const options = { month: 'short', day: 'numeric', timeZone: 'UTC' } as const
    return `${formatLocalizedDate(start, options)} – ${formatLocalizedDate(end, options)}`
  }

  // Library templates are edited through `focus`.
  const shownFocus = (week: any): string | null =>
    props.plan?.isTemplate ? week.focus : weekFocus(week)

  function formatFocus(focus: string) {
    return TRAINING_BLOCK_FOCUSES.some((option) => option.value === focus)
      ? t.value(`dashboard_focus_option_${focus.toLowerCase()}`)
      : focus
  }
</script>
