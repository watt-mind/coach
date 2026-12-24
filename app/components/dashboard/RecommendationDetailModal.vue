<template>
  <UModal
    v-model:open="isOpen"
    :title="t('recommendation_modal_title')"
    :description="t('recommendation_modal_description')"
  >
    <template #body>
      <div v-if="recommendation" class="space-y-4">
        <!-- Recommendation Badge -->
        <div v-if="recommendation.status === 'COMPLETED'" class="text-center">
          <UBadge
            :color="getRecommendationColor(recommendation.recommendation)"
            size="lg"
            class="text-lg px-4 py-2"
          >
            {{ getRecommendationLabel(recommendation.recommendation) }}
          </UBadge>
          <p class="text-sm text-muted mt-2">
            {{
              t('recommendation_modal_confidence', {
                percent: (recommendation.confidence * 100).toFixed(0)
              })
            }}
          </p>
        </div>

        <!-- Reasoning -->
        <div>
          <h4 class="text-sm font-semibold text-highlighted mb-2">
            {{ t('recommendation_modal_why') }}
          </h4>
          <p class="text-sm text-muted">{{ recommendation.reasoning }}</p>
        </div>

        <div v-if="activeRecoveryItems.length">
          <h4 class="text-sm font-semibold text-highlighted mb-2">
            {{ t('recovery_context_label') }}
          </h4>
          <div class="space-y-2">
            <div
              v-for="item in activeRecoveryItems"
              :key="item.id"
              class="rounded-xl border border-default px-3 py-3"
            >
              <div class="flex items-center gap-2">
                <UIcon :name="item.icon" class="w-4 h-4 text-primary" />
                <p class="text-sm font-medium">{{ item.label }}</p>
                <UBadge
                  v-if="item.origin"
                  :color="
                    item.sourceType === 'imported'
                      ? 'info'
                      : item.sourceType === 'manual_event'
                        ? 'warning'
                        : 'success'
                  "
                  variant="subtle"
                  size="sm"
                >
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
          <h4 class="text-sm font-semibold text-highlighted mb-2">
            {{ t('recommendation_modal_checkin') }}
          </h4>
          <p class="text-sm text-muted">{{ todayCheckinSummary.join(' • ') }}</p>
        </div>

        <!-- Key Factors -->
        <div v-if="recommendation.analysisJson?.key_factors">
          <h4 class="text-sm font-semibold text-highlighted mb-2">
            {{ t('recommendation_modal_key_factors') }}
          </h4>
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
        <div v-if="recommendation.analysisJson?.planned_workout">
          <h4 class="text-sm font-semibold text-highlighted mb-2">
            {{ t('recommendation_modal_original_plan') }}
          </h4>
          <div class="bg-muted p-3 rounded">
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
          <h4 class="text-sm font-semibold text-highlighted mb-2">
            {{ t('recommendation_modal_suggested_changes') }}
          </h4>
          <div class="bg-elevated p-3 rounded">
            <p class="font-medium">
              {{ recommendation.analysisJson.suggested_modifications.new_title }}
            </p>
            <p class="text-sm text-muted mb-2">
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

  const canAccept = computed(() => {
    const hasMods = !!props.recommendation?.analysisJson?.suggested_modifications
    const isAccepted = props.recommendation?.userAccepted === true
    return hasMods && !isAccepted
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
    }
  }

  function getRecommendationColor(rec: string): 'success' | 'warning' | 'error' | 'neutral' {
    const colors: Record<string, 'success' | 'warning' | 'error' | 'neutral'> = {
      proceed: 'success',
      modify: 'warning',
      reduce_intensity: 'warning',
      rest: 'error'
    }
    return colors[rec] || 'neutral'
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
