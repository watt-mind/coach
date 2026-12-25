<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import type { DropdownMenuItem } from '@nuxt/ui'
  import AnalysisDetails from '~/components/workouts/detail/AnalysisDetails.vue'
  import PlanComparison from '~/components/workouts/detail/PlanComparison.vue'
  import { getAnalysisStatusColor } from '~/utils/analysis-status'
  import { plainAnalysisText } from '~/utils/analysis-text'
  import { upperFirst } from '~/utils/enum-label'
  import { useEnumLabel } from '~/composables/useEnumLabel'
  import { planMatchKey } from '~/utils/plan-adherence'
  import { renderSafeMarkdown } from '~/utils/publicRichText'

  const props = defineProps<{
    workout: any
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

  const MAX_POINTS = 3
  const STATUS_RANK = { success: 0, info: 1, neutral: 1, warning: 2, error: 3 }

  const analysis = computed(() => props.workout.aiAnalysisJson || null)
  const hasAnalysis = computed(() => Boolean(analysis.value || props.workout.aiAnalysis))
  const plan = computed(() => props.workout.plannedWorkout || null)
  const adherence = computed(() => {
    const record = props.workout.planAdherence
    if (!plan.value || !record) return null
    // A comparison with an earlier plan says nothing about this one
    return record.plannedWorkoutId && record.plannedWorkoutId !== plan.value.id ? null : record
  })
  const score = computed<number | null>(() => adherence.value?.overallScore ?? null)

  const isQuotaSkipped = computed(
    () => props.workout.aiAnalysisStatus === 'QUOTA_EXCEEDED' && !hasAnalysis.value
  )
  const hasFailed = computed(
    () => props.workout.aiAnalysisStatus === 'FAILED' && !hasAnalysis.value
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
          {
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
        ]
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
    <div class="flex min-h-8 items-center justify-between gap-3">
      <h2 class="text-sm font-medium text-muted">{{ t('verdict_title') }}</h2>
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

    <p
      v-if="workout.aiAnalysisStatus === 'OUTDATED' && hasAnalysis && !analyzing"
      class="mt-2 flex flex-wrap items-center gap-2 text-sm text-warning"
    >
      {{ t('verdict_outdated') }}
      <UButton color="neutral" variant="outline" size="sm" @click="emit('analyze')">
        {{ t('verdict_analyze_again') }}
      </UButton>
    </p>
    <p
      v-if="statement"
      class="mt-1 max-w-prose whitespace-pre-wrap text-lg font-medium leading-relaxed text-highlighted lg:text-xl lg:leading-relaxed"
    >
      {{ statement }}
    </p>
    <!-- eslint-disable vue/no-v-html -- markdown of an analysis from before the structured format -->
    <div
      v-if="olderAnalysisHtml"
      class="prose prose-sm mt-3 max-w-prose dark:prose-invert"
      v-html="olderAnalysisHtml"
    />
    <!-- eslint-enable vue/no-v-html -->

    <p
      v-if="analyzing"
      class="mt-2 flex items-center gap-2 text-base text-muted"
      role="status"
      aria-live="polite"
    >
      <UIcon name="i-ph-circle-notch-bold" class="size-4 animate-spin" />
      {{ t('analysis_analyzing') }}
    </p>
    <div v-else-if="!hasAnalysis" class="mt-2">
      <p class="text-lg font-medium text-highlighted">
        {{
          isQuotaSkipped
            ? t('analysis_quota_skipped_title')
            : hasFailed
              ? t('analyzing_failed_title')
              : t('detail_audit_pending')
        }}
      </p>
      <p class="mt-1 max-w-prose text-base text-muted">
        {{
          isQuotaSkipped
            ? t('analysis_quota_skipped_desc')
            : hasFailed
              ? t('detail_analysis_not_finished')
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

    <div v-if="plan" class="mt-4 flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <template v-if="score !== null">
        <span class="text-2xl font-semibold tabular-nums text-highlighted">{{ score }}%</span>
        <span class="text-base font-medium text-highlighted">{{ t(planMatchKey(score)) }}</span>
      </template>
      <span v-else-if="!comparing" class="text-base text-muted">{{ t('adherence_pending') }}</span>
      <span v-if="comparing" class="flex items-center gap-2 text-sm text-muted" role="status">
        <UIcon name="i-ph-circle-notch-bold" class="size-4 animate-spin" />
        {{ t('adherence_running') }}
      </span>
      <span class="text-sm text-muted">
        {{ t('verdict_plan') }}
        <NuxtLink
          :to="`/workouts/planned/${plan.id}`"
          class="font-medium text-primary hover:underline"
          >{{ plan.title }}</NuxtLink
        >
      </span>
      <UButton
        v-if="score === null && !comparing"
        color="neutral"
        variant="outline"
        size="sm"
        @click="emit('compare')"
      >
        {{ t('verdict_compare') }}
      </UButton>
    </div>

    <ul
      v-if="points.length && !showDetails"
      class="mt-5 grid gap-x-8 gap-y-3 border-t border-default pt-5"
      :class="points.length === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'"
    >
      <li v-for="point in points" :key="point.title">
        <div class="flex items-center justify-between gap-2 sm:justify-start">
          <h3 class="text-sm font-semibold text-highlighted">{{ point.title }}</h3>
          <UBadge :color="point.color" variant="subtle" size="sm">
            {{ enumLabel(point.status) || upperFirst(point.status_label || '') }}
          </UBadge>
        </div>
        <p
          v-if="point.analysis_points?.[0]"
          class="mt-1 hidden text-sm leading-relaxed text-muted sm:block"
        >
          {{ plainAnalysisText(point.analysis_points[0]) }}
        </p>
      </li>
    </ul>

    <div v-if="nextTime && !showDetails" class="mt-5 border-t border-default pt-5">
      <h3 class="text-sm font-semibold text-highlighted">{{ t('detail_command_corrections') }}</h3>
      <p class="mt-1 max-w-prose text-base leading-relaxed text-default">
        <span v-if="nextTime.title" class="font-medium text-highlighted"
          >{{ plainAnalysisText(nextTime.title) }}:
        </span>
        {{ plainAnalysisText(nextTime.description) }}
      </p>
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
          :llm-usage-id="workout.llmUsageId"
          :initial-feedback="workout.feedback"
          :initial-feedback-text="workout.feedbackText"
        />
      </div>
    </div>
  </section>
</template>
