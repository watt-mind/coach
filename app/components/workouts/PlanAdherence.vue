<template>
  <div class="flex flex-col gap-5 border border-default bg-default p-4 rounded-xl sm:p-5">
    <div class="flex items-center justify-between">
      <h2 class="text-base font-semibold text-highlighted">
        {{ t('adherence_title') }}
      </h2>
      <div v-if="!readOnly" class="flex flex-wrap gap-2">
        <UButton
          v-if="plannedWorkout?.id"
          icon="i-ph-calendar-blank-bold"
          color="neutral"
          variant="ghost"
          size="sm"
          class="hidden sm:flex"
          :to="`/workouts/planned/${plannedWorkout.id}`"
        >
          {{ t('adherence_view_plan') }}
        </UButton>
        <UButton
          icon="i-ph-arrows-clockwise-bold"
          color="neutral"
          variant="ghost"
          size="sm"
          :loading="regenerating"
          @click="
            () => {
              void $emit('regenerate')
            }
          "
        >
          {{ adherence ? t('analysis_button_regenerate') : t('analysis_button_analyze') }}
        </UButton>
        <UButton
          v-if="plannedWorkout?.id"
          icon="i-ph-link-break-bold"
          color="neutral"
          variant="ghost"
          size="sm"
          :loading="unlinking"
          @click="
            () => {
              void $emit('unlink')
            }
          "
        >
          {{ t('detail_unlink') }}
        </UButton>
      </div>
    </div>

    <!-- TARGET OBJECTIVES CARD -->
    <div>
      <div class="flex flex-wrap items-center justify-between gap-6">
        <div class="min-w-0 w-full sm:flex-1 sm:min-w-[200px]">
          <div>
            <span class="text-xs font-medium text-muted">{{ t('adherence_objectives') }}</span>
          </div>
          <h3
            class="text-base font-semibold text-highlighted whitespace-normal break-words sm:truncate"
          >
            {{ plannedWorkout?.title || t('adherence_no_plan') }}
          </h3>
        </div>

        <div class="flex items-center gap-4">
          <!-- Compliance Score Dial (if exists) -->
          <div v-if="adherence" class="flex items-center gap-3">
            <div class="flex flex-col items-end">
              <span class="text-xs text-muted">{{ t('adherence_compliance') }}</span>
              <span class="text-sm font-semibold text-highlighted mt-0.5">{{
                getScoreLabel(adherence.overallScore)
              }}</span>
            </div>
            <span class="text-3xl font-semibold tabular-nums text-highlighted"
              >{{ adherence.overallScore
              }}<span class="text-lg font-normal text-muted">%</span></span
            >
          </div>

          <div v-else class="flex flex-wrap gap-2">
            <div
              v-if="plannedWorkout?.type"
              class="px-2.5 py-1 rounded-lg bg-elevated border border-default text-xs font-medium text-muted capitalize"
            >
              {{ activityTypeLabel(plannedWorkout.type) }}
            </div>
            <div
              v-if="plannedWorkout?.durationSec"
              class="px-2.5 py-1 rounded-lg bg-elevated border border-default text-xs font-medium text-muted"
            >
              {{ formatDuration(plannedWorkout.durationSec) }}
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- AUDIT RESULTS LAYER -->
    <div v-if="adherence" class="space-y-6 border-t border-default pt-5">
      <!-- Executive Summary (Briefing Style) -->
      <div>
        <div class="mb-1">
          <span class="text-xs font-medium text-muted">{{ t('adherence_briefing') }}</span>
        </div>
        <p class="max-w-3xl text-sm leading-relaxed text-default">
          {{ adherence.summary }}
        </p>
      </div>

      <!-- Deviations HUD Grid -->
      <div v-if="visibleDeviations.length > 0" class="flex flex-col gap-4">
        <h3 class="text-base font-semibold text-highlighted">
          {{ t('adherence_deviations') }}
        </h3>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div
            v-for="(dev, idx) in visibleDeviations"
            :key="idx"
            class="border-t border-default pt-4"
          >
            <div class="mb-2 flex items-center justify-between">
              <span class="text-xs font-semibold text-default capitalize">{{ dev.metric }}</span>
              <div
                class="px-2 py-0.5 rounded border font-semibold text-2xs transition-colors duration-500"
                :class="[
                  isExtremeDeviation(dev.deviation)
                    ? 'border-error/25 text-error bg-error/10'
                    : 'border-warning/25 text-warning bg-warning/10'
                ]"
              >
                {{ dev.deviation }}
              </div>
            </div>
            <div class="flex flex-col gap-2">
              <div class="flex items-center gap-4 tabular-nums text-2xs font-semibold">
                <div class="flex flex-col">
                  <span class="text-muted text-2xs mb-0.5">{{ t('adherence_planned') }}</span>
                  <span class="text-toned">{{ dev.planned }}</span>
                </div>
                <div class="w-px h-6 bg-accented" />
                <div class="flex flex-col">
                  <span class="text-muted text-2xs mb-0.5">{{ t('adherence_actual') }}</span>
                  <span class="text-highlighted">{{ dev.actual }}</span>
                </div>
              </div>
              <p
                class="text-xs text-muted font-medium leading-relaxed border-l border-default pl-3 py-1"
              >
                "{{ dev.impact }}"
              </p>
            </div>
          </div>
        </div>
      </div>

      <!-- Strategic Recommendations -->
      <div
        v-if="adherence.recommendations && adherence.recommendations.length > 0"
        class="border-t border-default pt-6"
      >
        <h3 class="text-base font-semibold text-highlighted mb-6">
          {{ t('adherence_corrections') }}
        </h3>
        <div class="space-y-5">
          <div
            v-for="(rec, idx) in adherence.recommendations"
            :key="idx"
            class="flex items-start gap-4 text-sm text-default font-medium group/rec"
          >
            <div class="w-1.5 h-1.5 rounded-full bg-primary mt-1.5 shrink-0 transition-all" />
            <span class="leading-relaxed">{{ rec }}</span>
          </div>
        </div>
      </div>

      <div v-if="adherence.analyzedAt" class="text-xs font-medium text-muted text-center pt-4">
        {{ t('adherence_synced', { date: formatDay(adherence.analyzedAt) }) }}
      </div>
    </div>

    <!-- PENDING SCANNING STATE -->
    <div v-else-if="regenerating" class="flex flex-col items-center justify-center py-20">
      <div class="relative w-24 h-24 mb-8">
        <div class="absolute inset-0 rounded-full border-2 border-primary/25 animate-ping" />
        <div class="absolute inset-0 rounded-full border-t-2 border-primary animate-spin" />
        <div class="absolute inset-4 rounded-full border border-primary/25 animate-pulse" />
        <div class="absolute inset-0 flex items-center justify-center">
          <UIcon name="i-ph-sparkle-bold" class="w-8 h-8 text-muted" />
        </div>
      </div>
      <p class="text-sm font-semibold text-highlighted animate-pulse">
        {{ t('adherence_running') }}
      </p>
      <p class="text-xs text-muted mt-2">
        {{ t('adherence_scanning') }}
      </p>
    </div>

    <!-- INITIAL STATE -->
    <div v-else class="flex flex-col items-center justify-center py-20 text-center group">
      <div
        class="w-20 h-20 bg-default rounded-xl flex items-center justify-center mb-8 border border-default group-hover:border-primary/25 transition-colors"
      >
        <UIcon
          name="i-ph-sliders-horizontal-bold"
          class="w-10 h-10 text-dimmed group-hover:text-primary transition-colors"
        />
      </div>
      <h3 class="text-base font-semibold text-highlighted mb-2">
        {{ t('adherence_pending') }}
      </h3>
      <p class="text-xs text-muted mt-1 max-w-sm mx-auto leading-relaxed">
        {{ t('adherence_pending_desc') }}
      </p>
      <UButton
        v-if="!readOnly"
        size="lg"
        color="primary"
        variant="solid"
        class="mt-10 font-semibold text-xs px-10 py-4 rounded-xl"
        @click="
          () => {
            void $emit('regenerate')
          }
        "
      >
        {{ t('adherence_analyze') }}
      </UButton>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useEnumLabel } from '~/composables/useEnumLabel'
  import { useTranslate } from '@tolgee/vue'

  const { activityTypeLabel } = useEnumLabel()

  const { t } = useTranslate('workout')
  const props = defineProps<{
    adherence: any | null
    regenerating: boolean
    unlinking?: boolean
    plannedWorkout?: {
      id: string
      title: string
      type?: string
      durationSec?: number
    }
    readOnly?: boolean
  }>()

  defineEmits(['regenerate', 'unlink'])

  const visibleDeviations = computed(() =>
    (props.adherence?.deviations || []).filter(
      (dev: any) => typeof dev?.deviation === 'string' && dev.deviation.length > 0
    )
  )

  function isExtremeDeviation(deviation: string) {
    const normalized = deviation.toLowerCase()
    return normalized.includes('high') || normalized.includes('low')
  }

  const { formatDuration } = useFormatters()
  const { timezone } = useFormat()
  const { formatLocalizedDate } = useLocalizedDate()
  const formatDay = (date: string | Date) =>
    formatLocalizedDate(date, { month: 'short', day: 'numeric', timeZone: timezone.value })

  function getScoreLabel(score: number) {
    if (score >= 90) return t.value('adherence_score_high')
    if (score >= 75) return t.value('adherence_score_functional')
    if (score >= 60) return t.value('adherence_score_partial')
    return t.value('adherence_score_critical')
  }
</script>
