<template>
  <UModal
    v-model:open="isOpen"
    :title="t('recommendation_modal_title')"
    :description="t('recommendation_modal_description')"
  >
    <template #body>
      <div v-if="recommendation" class="space-y-4">
        <div v-if="recommendation.status === 'COMPLETED'">
          <p class="text-2xl font-semibold tracking-tight text-highlighted">
            {{
              allDone
                ? t('training_recommendation_done_title')
                : isUnplannedSessionAdvice(recommendation)
                  ? t('training_recommendation_no_workout')
                  : getRecommendationLabel(recommendation.recommendation)
            }}
          </p>
          <p class="text-sm text-muted">
            {{
              t('recommendation_modal_confidence', {
                percent: formatNumber(recommendation.confidence * 100)
              })
            }}
          </p>
        </div>

        <!-- Reasoning -->
        <div>
          <h3 class="text-base font-semibold text-highlighted mb-1">
            {{ t('recommendation_modal_why') }}
          </h3>
          <p class="text-base">{{ recommendation.reasoning }}</p>
        </div>

        <div v-if="activeRecoveryItems.length">
          <h3 class="text-base font-semibold text-highlighted mb-1">
            {{ t('recovery_context_label') }}
          </h3>
          <div class="space-y-2">
            <div v-for="item in activeRecoveryItems" :key="item.id">
              <div class="flex items-center gap-2">
                <UIcon :name="item.icon" class="w-4 h-4 text-muted" />
                <p class="text-sm font-medium">{{ item.label }}</p>
                <UBadge v-if="item.origin" color="neutral" variant="subtle" size="sm">
                  {{ item.origin }}
                </UBadge>
              </div>
              <p class="mt-1 text-sm text-muted">
                {{ item.description || t('recommendation_modal_recovery_visible') }}
              </p>
            </div>
          </div>
        </div>

        <div v-if="todayCheckinSummary.length">
          <h3 class="text-base font-semibold text-highlighted mb-1">
            {{ t('recommendation_modal_checkin') }}
          </h3>
          <p class="text-sm text-muted">{{ todayCheckinSummary.join(' • ') }}</p>
        </div>

        <!-- Key Factors -->
        <div v-if="recommendation.analysisJson?.key_factors">
          <h3 class="text-base font-semibold text-highlighted mb-1">
            {{ t('recommendation_modal_key_factors') }}
          </h3>
          <ul class="space-y-1">
            <li
              v-for="(factor, idx) in recommendation.analysisJson.key_factors"
              :key="idx"
              class="text-sm flex gap-2"
            >
              <UIcon name="i-ph-caret-right-bold" class="w-4 h-4 mt-0.5" />
              <span>{{ factor }}</span>
            </li>
          </ul>
        </div>

        <!-- Planned Workout -->
        <div
          v-if="
            recommendation.analysisJson?.planned_workout &&
            !isUnplannedSessionAdvice(recommendation)
          "
        >
          <h3 class="text-base font-semibold text-highlighted mb-1">
            {{ t('recommendation_modal_original_plan') }}
          </h3>
          <div>
            <p class="font-medium">
              {{ recommendation.analysisJson.planned_workout.original_title }}
            </p>
            <p class="text-sm text-muted">
              {{
                t('recommendation_modal_duration_tss', {
                  minutes: recommendation.analysisJson.planned_workout.original_duration_min,
                  tss: recommendation.analysisJson.planned_workout.original_tss
                })
              }}
            </p>
          </div>
        </div>

        <!-- Suggested Modifications -->
        <div v-if="recommendation.analysisJson?.suggested_modifications">
          <h3 class="text-base font-semibold text-highlighted mb-1">
            {{ t('recommendation_modal_suggested_changes') }}
          </h3>
          <div>
            <p class="font-medium">
              {{ recommendation.analysisJson.suggested_modifications.new_title }}
            </p>
            <p
              v-if="recommendation.analysisJson.suggested_modifications.new_duration_min"
              class="text-sm text-muted mb-2"
            >
              {{
                t('recommendation_modal_duration_tss', {
                  minutes: recommendation.analysisJson.suggested_modifications.new_duration_min,
                  tss: recommendation.analysisJson.suggested_modifications.new_tss
                })
              }}
            </p>
            <p class="text-sm">
              {{ recommendation.analysisJson.suggested_modifications.description }}
            </p>
          </div>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex gap-2 justify-end items-center w-full">
        <!-- Debug Info (Temporary) -->
        <!-- <div class="text-xs text-muted mr-auto">
          HasMods: {{ !!recommendation?.analysisJson?.suggested_modifications }}
          Accepted: {{ recommendation?.userAccepted }}
        </div> -->

        <UButton
          color="neutral"
          variant="outline"
          @click="
            () => {
              isOpen = false
            }
          "
        >
          {{ t('common_close') }}
        </UButton>
        <UButton
          v-if="canAccept"
          color="primary"
          variant="solid"
          :loading="accepting"
          @click="
            () => {
              void handleAccept()
            }
          "
        >
          {{ t('recommendation_modal_accept') }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { isUnplannedSessionAdvice } from '~/utils/recommendation'
  import { todayAnswer } from '~/utils/today-answer'
  import type { RecoveryContextItem } from '~/types/recovery-context'

  const { t } = useTranslate('dashboard')

  const props = defineProps<{
    open: boolean
    recommendation: any
  }>()

  const emit = defineEmits(['update:open', 'accepted'])
  const recommendationStore = useRecommendationStore()
  const checkinStore = useCheckinStore()
  const accepting = ref(false)
  const { activeToday } = useRecoveryContext(computed(() => 14))

  const isOpen = computed({
    get: () => props.open,
    set: (value) => emit('update:open', value)
  })

  /** Advice that was made after today's training also counts no open workout. */
  const allDone = computed(
    () => todayAnswer(recommendationStore.todayWorkouts, props.recommendation).allDone
  )

  const canAccept = computed(() => {
    const hasMods = !!props.recommendation?.analysisJson?.suggested_modifications
    const isAccepted = props.recommendation?.userAccepted === true
    // Advice that failed or is still being written has no changes to accept yet
    return hasMods && !isAccepted && props.recommendation.status === 'COMPLETED'
  })

  const activeRecoveryItems = computed<RecoveryContextItem[]>(() => activeToday.value)
  const todayCheckinSummary = computed(() => {
    const questions = checkinStore.currentCheckin?.questions || []
    return questions
      .filter((question: any) => question.answer)
      .slice(0, 4)
      .map((question: any) => `${question.text}: ${question.answer}`)
  })

  async function handleAccept() {
    if (!props.recommendation?.id) return

    accepting.value = true
    const success = await recommendationStore.acceptRecommendation(props.recommendation.id)
    accepting.value = false

    if (success) {
      emit('accepted')
      isOpen.value = false
    } else if (recommendationStore.todayRecommendation?.id !== props.recommendation?.id) {
      isOpen.value = false
    }
  }

  function getRecommendationLabel(rec: string) {
    const labels: Record<string, string> = {
      proceed: t.value('training_recommendation_label_proceed'),
      modify: t.value('training_recommendation_label_modify'),
      reduce_intensity: t.value('training_recommendation_label_reduce'),
      rest: t.value('training_recommendation_label_rest')
    }
    return labels[rec] || rec
  }
</script>
