<template>
  <UModal
    v-model:open="isOpen"
    :ui="{ content: 'sm:max-w-md' }"
    :title="t('glycogen_modal_title')"
    :description="t('glycogen_modal_description')"
  >
    <template #body>
      <div class="space-y-4">
        <p class="text-3xl font-semibold tabular-nums" :class="tankColorClass">{{ percentage }}%</p>

        <div class="divide-y divide-default">
          <!-- Baseline -->
          <div class="py-3">
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0">
                <p class="text-sm font-semibold text-default">{{ t('glycogen_modal_midnight') }}</p>
                <p class="text-xs text-muted">{{ t('glycogen_modal_source_circadian') }}</p>
              </div>
              <p class="whitespace-nowrap text-sm font-semibold text-highlighted">
                +{{ breakdown.midnightBaseline }}%
              </p>
            </div>
          </div>

          <!-- BMR Drain -->
          <div v-if="breakdown.restingMetabolism" class="py-3">
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0">
                <p class="text-sm font-semibold text-default">{{ t('glycogen_modal_resting') }}</p>
                <p class="text-xs text-muted">{{ t('glycogen_modal_source_bmr') }}</p>
              </div>
              <p class="whitespace-nowrap text-sm font-semibold text-error">
                -{{ breakdown.restingMetabolism }}%
              </p>
            </div>
          </div>

          <!-- Replenishment -->
          <div class="space-y-2 py-3">
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0">
                <p class="text-sm font-semibold text-default">
                  {{ t('glycogen_modal_replenishment') }}
                </p>
                <p class="text-xs text-muted">{{ t('glycogen_modal_source_journal') }}</p>
              </div>
              <p class="whitespace-nowrap text-sm font-semibold text-success">
                +{{ breakdown.replenishment.value }}%
              </p>
            </div>
            <div class="flex items-center justify-between gap-3 text-xs font-medium text-muted">
              <span>{{
                t('glycogen_modal_carbs', {
                  actual: Math.round(breakdown.replenishment.actualCarbs),
                  target: Math.round(breakdown.replenishment.targetCarbs)
                })
              }}</span>
              <span>{{ t('glycogen_modal_of_goal', { percent: replenishmentPct }) }}</span>
            </div>
          </div>

          <!-- Depletion -->
          <div class="space-y-2 py-3">
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0">
                <p class="text-sm font-semibold text-default">
                  {{ t('glycogen_modal_depletion') }}
                </p>
                <p class="text-xs text-muted">{{ t(depletionSource) }}</p>
              </div>
              <p class="whitespace-nowrap text-sm font-semibold text-error">
                -{{ totalDepletion }}%
              </p>
            </div>
            <p v-if="breakdown.depletion.length === 0" class="text-xs text-muted">
              {{ t('glycogen_modal_no_sessions') }}
            </p>
            <div v-else class="space-y-2 ps-3">
              <div
                v-for="(event, i) in breakdown.depletion"
                :key="i"
                class="flex items-center justify-between gap-3 text-xs font-medium"
              >
                <div class="min-w-0">
                  <p class="truncate font-semibold text-default">{{ event.title }}</p>
                  <p class="text-muted">
                    {{
                      t('glycogen_modal_session', {
                        minutes: event.durationMin,
                        percent: Math.round(event.intensity * 100)
                      })
                    }}
                  </p>
                  <p v-if="event.projected" class="text-muted">{{ t('glycogen_modal_planned') }}</p>
                </div>
                <span class="font-semibold text-error">-{{ event.value }}%</span>
              </div>
            </div>
          </div>
        </div>

        <div class="rounded-lg bg-primary/10 p-3">
          <p class="text-xs font-semibold text-primary">{{ t('glycogen_modal_coach_tip') }}</p>
          <p class="mt-1 text-sm leading-relaxed text-default">{{ actionableTip }}</p>
        </div>

        <div class="space-y-2 text-xs leading-relaxed text-muted">
          <p>{{ t('glycogen_modal_logic_text', { baseline: breakdown.midnightBaseline }) }}</p>
          <p v-if="projectionNote">{{ projectionNote }}</p>
        </div>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import type { GlycogenBreakdown } from '~/types/nutrition'

  const { t } = useTranslate('dashboard')

  const props = defineProps<{
    modelValue: boolean
    percentage: number
    state: number
    advice: string
    breakdown: GlycogenBreakdown
    coachTip?: string
    projectionNote?: string
  }>()

  const emit = defineEmits<{
    'update:modelValue': [value: boolean]
  }>()

  const isOpen = computed({
    get: () => props.modelValue,
    set: (val) => emit('update:modelValue', val)
  })

  const replenishmentPct = computed(() => {
    if (props.breakdown.replenishment.targetCarbs <= 0) return 0
    return Math.round(
      (props.breakdown.replenishment.actualCarbs / props.breakdown.replenishment.targetCarbs) * 100
    )
  })

  const totalDepletion = computed(() => {
    return props.breakdown.depletion.reduce((sum, e) => sum + e.value, 0)
  })

  const depletionSource = computed(() => {
    const events = props.breakdown.depletion
    const projected = events.filter((event) => event.projected).length
    if (!projected) return 'glycogen_modal_source_history'
    return projected === events.length
      ? 'glycogen_modal_source_plan'
      : 'glycogen_modal_source_mixed'
  })

  const tankColorClass = computed(() => {
    if (props.state === 1) return 'text-success'
    if (props.state === 2) return 'text-warning'
    return 'text-error'
  })

  const actionableTip = computed(() => {
    if (props.coachTip) return props.coachTip

    if (props.state === 3) {
      return t.value('glycogen_modal_tip_critical', {
        grams: Math.max(40, Math.round(props.breakdown.replenishment.targetCarbs * 0.2))
      })
    }
    if (props.state === 2) {
      if (props.breakdown.depletion.some((event) => !event.projected)) {
        return t.value('glycogen_modal_tip_drained')
      }
      if (props.breakdown.depletion.length > 0) {
        return t.value('glycogen_modal_tip_projected')
      }
      return t.value('glycogen_modal_tip_maintenance')
    }
    return t.value('glycogen_modal_tip_optimal')
  })
</script>
