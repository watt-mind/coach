<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import type { DropdownMenuItem } from '@nuxt/ui'
  import { isAnalysisOutdated } from '#shared/analysis-status'
  import { readPlanAdherence } from '#shared/plan-adherence'
  import AnalysisDetails from '~/components/workouts/detail/AnalysisDetails.vue'
  import PlanComparison from '~/components/workouts/detail/PlanComparison.vue'
  import { getAnalysisStatusColor } from '~/utils/analysis-status'
  import { plainAnalysisText } from '~/utils/analysis-text'
  import { upperFirst } from '~/utils/enum-label'
  import { useEnumLabel } from '~/composables/useEnumLabel'
  import { planMatchKey } from '~/utils/plan-adherence'
  import { planResult } from '~/utils/plan-vs-done'
  import { renderSafeMarkdown } from '~/utils/publicRichText'

  const props = defineProps<{
    workout: any
    /** The most important numbers, each with what was planned for it, if anything was. */
    numbers: { key: string; label: string; value: string | number; unit?: string; note?: string }[]
    analyzing: boolean
    comparing: boolean
    unlinking: boolean
    publishing: boolean
    canPublish: boolean
    /** The weekly quota was reached when this workout was due, but there is room again now. */
    canAnalyzeAgain: boolean
  }>()

  const emit = defineEmits<{
    analyze: []
    compare: []
    publish: []
    unlink: []
    upgrade: []
  }>()

  const { t } = useTranslate('workout')
  const { enumLabel } = useEnumLabel()
  const { timezone } = useFormat()
  const { formatLocalizedDate } = useLocalizedDate()

  const showDetails = ref(false)
  defineExpose({ openDetails: () => (showDetails.value = true) })

  const LEAD = 'text-lg leading-relaxed text-highlighted'
  const MAX_POINTS = 3
  const STATUS_RANK = { success: 0, info: 1, neutral: 1, warning: 2, error: 3 }

  const analysis = computed(() => props.workout.aiAnalysisJson || null)
  const hasAnalysis = computed(() => Boolean(analysis.value || props.workout.aiAnalysis))
  const plan = computed(() => props.workout.plannedWorkout || null)
  const comparison = computed(() => {
    const record = props.workout.planAdherence
    // A comparison with an earlier plan says nothing about this one
    const isOfPlan =
      plan.value && (!record?.plannedWorkoutId || record.plannedWorkoutId === plan.value.id)
    return readPlanAdherence<any>(isOfPlan ? record : null)
  })
  const adherence = computed(() => comparison.value.result)
  const score = computed<number | null>(() => adherence.value?.overallScore ?? null)

  /** The coach's comparison once there is one, until then what the numbers say. */
  const result = computed(() => {
    if (score.value !== null) return t.value(planMatchKey(score.value))
    const fromNumbers = planResult(plan.value, {
      ...props.workout,
      sharesPlan: plan.value?.completedWorkouts?.length > 1
    })
    return fromNumbers ? t.value(`result_${fromNumbers}`) : ''
  })

  const isQuotaSkipped = computed(
    () => props.workout.aiAnalysisStatus === 'QUOTA_EXCEEDED' && !hasAnalysis.value
  )
  const hasFailed = computed(
    () => props.workout.aiAnalysisStatus === 'FAILED' && !hasAnalysis.value
  )

  const isEmpty = computed(
    () => props.workout.aiAnalysisStatus === 'SKIPPED_EMPTY' && !hasAnalysis.value
  )

  const statement = computed(() =>
    plainAnalysisText(analysis.value?.executive_summary || adherence.value?.summary)
  )
  const olderAnalysisHtml = computed(() =>
    analysis.value ? '' : renderSafeMarkdown(props.workout.aiAnalysis)
  )

  // The strongest points, but never without the weakest one: praise alone would mislead.
  const points = computed(() => {
    const sections = ((analysis.value?.sections || []) as any[])
      .filter((section) => section?.title)
      .map((section) => ({ ...section, color: getAnalysisStatusColor(section.status) }))
      .sort((a, b) => STATUS_RANK[a.color as 'info'] - STATUS_RANK[b.color as 'info'])
    if (sections.length <= MAX_POINTS) return sections
    return [...sections.slice(0, MAX_POINTS - 1), sections.at(-1)!]
  })

  const nextTime = computed(() => {
    const recommendation = analysis.value?.recommendations?.[0]
    if (recommendation) return recommendation as { title?: string; description?: string }
    const fromPlan = adherence.value?.recommendations?.[0]
    return fromPlan ? { description: fromPlan as string } : null
  })

  const hasDetails = computed(() => Boolean(analysis.value || adherence.value?.summary))

  const menuItems = computed(() => {
    const analysisActions: DropdownMenuItem[] = []
    if (hasAnalysis.value) {
      analysisActions.push({
        label: t.value('verdict_analyze_again'),
        icon: 'i-ph-arrows-clockwise-bold',
        disabled: props.analyzing,
        onSelect: () => emit('analyze')
      })
    }
    if (props.canPublish) {
      analysisActions.push({
        label: t.value('verdict_publish'),
        icon: 'i-ph-paper-plane-tilt-bold',
        disabled: props.publishing || props.analyzing,
        onSelect: () => emit('publish')
      })
    }
    const planActions: DropdownMenuItem[] = plan.value
      ? [
          // One leg of a race can't be measured by the plan of all of it.
          props.workout.isPlanComparable !== false && {
            label: t.value(score.value === null ? 'verdict_compare' : 'verdict_compare_again'),
            icon: 'i-ph-arrows-left-right-bold',
            disabled: props.comparing,
            onSelect: () => emit('compare')
          },
          {
            label: t.value('adherence_view_plan'),
            icon: 'i-ph-calendar-blank-bold',
            to: `/workouts/planned/${plan.value.id}`
          },
          {
            label: t.value('verdict_unlink'),
            icon: 'i-ph-link-break-bold',
            disabled: props.unlinking,
            onSelect: () => emit('unlink')
          }
        ].filter((item) => item !== false)
      : []
    return [analysisActions, planActions].filter((group) => group.length)
  })

  const analyzedOn = computed(() =>
    props.workout.aiAnalyzedAt
      ? formatLocalizedDate(props.workout.aiAnalyzedAt, {
          month: 'long',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
          timeZone: timezone.value
        })
      : ''
  )
</script>

<template>
  <section class="rounded-xl border border-default bg-default p-4 sm:p-5">
    <div class="flex items-start justify-between gap-3">
      <div class="min-w-0">
        <p v-if="plan" class="text-sm text-muted">
          {{ t('verdict_plan') }}
          <NuxtLink
            :to="`/workouts/planned/${plan.id}`"
            class="font-medium text-primary hover:underline"
            >{{ plan.title }}</NuxtLink
          >
        </p>
        <h2 v-if="result" class="mt-1 text-2xl font-semibold text-highlighted sm:text-3xl">
          {{ result }}
          <span v-if="score !== null" class="ml-1 font-normal tabular-nums text-muted"
            >{{ score }}%</span
          >
        </h2>
        <h2 v-else class="text-sm font-medium text-muted">{{ t('verdict_title') }}</h2>
        <p
          v-if="comparing"
          class="mt-1 flex items-center gap-2 text-sm text-muted"
          role="status"
          aria-live="polite"
        >
          <UIcon name="i-ph-circle-notch-bold" class="size-4 animate-spin" />
          {{ t('adherence_running') }}
        </p>
        <p
          v-else-if="comparison.hasFailed"
          class="mt-1 flex flex-wrap items-center gap-2 text-sm text-warning"
        >
          {{ t('detail_adherence_failed') }}
          <UButton color="neutral" variant="outline" size="sm" @click="emit('compare')">
            {{ t('verdict_compare_again') }}
          </UButton>
        </p>
      </div>
      <UDropdownMenu v-if="menuItems.length" :items="menuItems" :content="{ align: 'end' }">
        <UButton
          icon="i-ph-dots-three-bold"
          color="neutral"
          variant="ghost"
          size="sm"
          :loading="publishing || unlinking"
          :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
        />
      </UDropdownMenu>
    </div>

    <!-- Without a plan the coach's sentence is the answer, so it comes before the numbers. -->
    <p v-if="statement && !result" class="mt-1 max-w-prose whitespace-pre-wrap" :class="LEAD">
      {{ statement }}
    </p>

    <dl
      v-if="numbers.length"
      class="mt-5 grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-4"
      data-testid="result-numbers"
    >
      <div v-for="number in numbers" :key="number.key" class="min-w-0">
        <dt class="wrap-break-word hyphens-auto text-sm text-muted">{{ number.label }}</dt>
        <dd class="tabular-nums">
          <span class="whitespace-nowrap text-2xl font-semibold text-highlighted"
            >{{ number.value
            }}<span v-if="number.unit" class="ml-1 text-sm font-normal text-muted">{{
              number.unit
            }}</span></span
          >
          <span v-if="number.note" class="block text-sm text-muted">{{ number.note }}</span>
        </dd>
      </div>
    </dl>

    <p
      v-if="isAnalysisOutdated(workout) && hasAnalysis && !analyzing"
      class="mt-4 flex flex-wrap items-center gap-2 text-sm text-warning"
    >
      {{ t('verdict_outdated') }}
      <UButton color="neutral" variant="outline" size="sm" @click="emit('analyze')">
        {{ t('verdict_analyze_again') }}
      </UButton>
    </p>
    <!-- eslint-disable vue/no-v-html -- markdown of an analysis from before the structured format -->
    <div
      v-if="olderAnalysisHtml"
      class="prose prose-sm mt-3 max-w-prose dark:prose-invert"
      v-html="olderAnalysisHtml"
    />
    <!-- eslint-enable vue/no-v-html -->

    <div
      v-if="(statement && result) || (!showDetails && (nextTime || points.length))"
      class="mt-5 grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_24rem] lg:gap-8"
    >
      <div class="min-w-0 space-y-4 empty:hidden">
        <p v-if="statement && result" class="max-w-prose whitespace-pre-wrap" :class="LEAD">
          {{ statement }}
        </p>
        <ul v-if="points.length && !showDetails" class="flex flex-wrap gap-x-6 gap-y-2">
          <li v-for="point in points" :key="point.title" class="flex items-center gap-2 text-sm">
            <span class="text-default">{{ point.title }}</span>
            <UBadge :color="point.color" variant="subtle" size="sm">
              {{ enumLabel(point.status) || upperFirst(point.status_label || '') }}
            </UBadge>
          </li>
        </ul>
      </div>
      <div v-if="nextTime && !showDetails" class="rounded-lg bg-muted p-4">
        <h3 class="text-sm font-semibold text-highlighted">
          {{ t('detail_command_corrections') }}
        </h3>
        <p class="mt-1 text-base leading-relaxed text-default">
          <span v-if="nextTime.title" class="font-medium text-highlighted"
            >{{ plainAnalysisText(nextTime.title) }}:
          </span>
          {{ plainAnalysisText(nextTime.description) }}
        </p>
      </div>
    </div>

    <p
      v-if="analyzing"
      class="mt-4 flex items-center gap-2 text-base text-muted"
      role="status"
      aria-live="polite"
    >
      <UIcon name="i-ph-circle-notch-bold" class="size-4 animate-spin" />
      {{ t('analysis_analyzing') }}
    </p>
    <div v-else-if="!hasAnalysis" class="mt-5 border-t border-default pt-5">
      <p class="text-lg font-medium text-highlighted">
        {{
          isQuotaSkipped
            ? t('analysis_quota_skipped_title')
            : hasFailed
              ? t('analyzing_failed_title')
              : isEmpty
                ? t('analysis_empty_title')
                : t('detail_audit_pending')
        }}
      </p>
      <p class="mt-1 max-w-prose text-base text-muted">
        {{
          isQuotaSkipped
            ? t('analysis_quota_skipped_desc')
            : hasFailed
              ? t('detail_analysis_not_finished')
              : isEmpty
                ? t('analysis_empty_desc')
                : t('detail_audit_pending_desc')
        }}
      </p>
      <div class="mt-4 flex flex-wrap gap-2">
        <UButton
          v-if="!isQuotaSkipped || canAnalyzeAgain"
          icon="i-ph-sparkle-bold"
          @click="emit('analyze')"
        >
          {{ isQuotaSkipped ? t('analysis_quota_skipped_retry') : t('analysis_button_analyze') }}
        </UButton>
        <UButton
          v-if="isQuotaSkipped"
          :color="canAnalyzeAgain ? 'neutral' : 'primary'"
          :variant="canAnalyzeAgain ? 'outline' : 'solid'"
          @click="emit('upgrade')"
        >
          {{ t('analysis_quota_skipped_upgrade') }}
        </UButton>
      </div>
    </div>

    <div v-if="showDetails && hasDetails" class="mt-5 space-y-6 border-t border-default pt-5">
      <AnalysisDetails v-if="analysis" :analysis="analysis" />
      <div v-if="adherence" :class="analysis && 'border-t border-default pt-5'">
        <h3 class="mb-3 text-base font-semibold text-highlighted">{{ t('adherence_title') }}</h3>
        <PlanComparison :adherence="adherence" />
      </div>
    </div>

    <div
      v-if="hasDetails || workout.llmUsageId"
      class="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2"
    >
      <UButton
        v-if="hasDetails"
        color="neutral"
        variant="ghost"
        size="sm"
        class="-ml-2"
        :trailing-icon="showDetails ? 'i-ph-caret-up-bold' : 'i-ph-caret-down-bold'"
        :aria-expanded="showDetails"
        @click="showDetails = !showDetails"
      >
        {{ showDetails ? t('verdict_details_hide') : t('verdict_details_show') }}
      </UButton>
      <div v-if="showDetails || !hasDetails" class="flex items-center gap-3">
        <span v-if="hasAnalysis && analyzedOn" class="text-xs text-muted">{{
          t('detail_sync_completed', { date: analyzedOn })
        }}</span>
        <AiFeedback
          v-if="workout.llmUsageId"
          :key="workout.llmUsageId"
          :llm-usage-id="workout.llmUsageId"
          :initial-feedback="workout.feedback"
          :initial-feedback-text="workout.feedbackText"
        />
      </div>
    </div>
  </section>
</template>
