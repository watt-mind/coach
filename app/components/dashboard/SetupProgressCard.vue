<template>
  <div
    v-if="status"
    aria-live="polite"
    class="border border-default bg-default px-4 py-3 rounded-xl sm:pl-5"
  >
    <div class="flex flex-col gap-3 sm:gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div class="min-w-0 flex-1 space-y-0.5">
        <div class="flex items-start gap-2">
          <UIcon
            v-if="step === 'importing' || step === 'running'"
            name="i-ph-circle-notch-bold"
            class="size-5 text-primary animate-spin shrink-0"
          />
          <UIcon
            v-else-if="step === 'import_failed' || step === 'failed'"
            name="i-ph-warning-bold"
            class="w-5 h-5 text-error shrink-0 mt-0.5"
          />
          <UIcon v-else name="i-ph-sparkle-bold" class="size-5 text-primary shrink-0" />
          <h2 class="text-sm font-semibold text-highlighted flex-1 min-w-0">
            {{ headline }}
          </h2>
          <UButton
            v-if="!status.activationComplete"
            color="neutral"
            variant="ghost"
            size="sm"
            icon="i-ph-x-bold"
            class="shrink-0 -mt-1 -mr-1 sm:hidden"
            :aria-label="t('setup_progress_dismiss')"
            @click="emit('dismiss')"
          />
        </div>
        <p class="pl-7 text-sm text-muted">{{ description }}</p>
        <p v-if="failedNames" class="pl-7 text-sm text-muted" data-testid="partial-import">
          <UIcon name="i-ph-warning-bold" class="mr-1 size-4 align-[-0.15em] text-error" />
          {{ t('setup_progress_partial_failed', { providers: failedNames }) }}
        </p>
        <p
          v-if="status.workoutCount > 0 || status.wellnessCount > 0"
          class="pl-7 text-xs text-muted"
        >
          {{
            t('setup_progress_data_summary', {
              workouts: status.workoutCount,
              wellness: status.wellnessCount
            })
          }}
        </p>
      </div>

      <div class="flex w-full sm:w-auto flex-col sm:flex-row gap-2 shrink-0 sm:justify-end">
        <UButton
          v-if="action"
          color="primary"
          size="sm"
          block
          :icon="action.icon"
          :loading="isStarting"
          class="sm:w-auto"
          @click="action.run"
        >
          {{ t(action.label) }}
        </UButton>
        <UButton
          v-if="failedNames"
          color="neutral"
          variant="outline"
          size="sm"
          block
          icon="i-ph-arrows-clockwise-bold"
          class="sm:w-auto"
          @click="emit('sync')"
        >
          {{ t('setup_progress_retry_sync') }}
        </UButton>
        <UButton
          v-if="link"
          color="neutral"
          variant="outline"
          size="sm"
          block
          class="sm:w-auto"
          :to="link.to"
        >
          {{ t(link.label) }}
        </UButton>
        <UButton
          v-if="!status.activationComplete"
          color="neutral"
          variant="ghost"
          size="sm"
          icon="i-ph-x-bold"
          class="hidden sm:inline-flex"
          :aria-label="t('setup_progress_dismiss')"
          @click="emit('dismiss')"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import type { OnboardingStatus } from '#shared/onboarding-status'
  import { getSourceName } from '~/utils/workout-source'

  const props = defineProps<{
    status: OnboardingStatus | null
    /** The first insight was asked for and the answer is not there yet. */
    isStarting?: boolean
  }>()

  const emit = defineEmits<{
    sync: []
    'start-insight': [retry: boolean]
    complete: []
    dismiss: []
  }>()

  const { t } = useTranslate('onboarding')

  type SetupStep =
    | 'connect'
    | 'importing'
    | 'import_failed'
    | 'empty'
    | Exclude<OnboardingStatus['insightState'], 'waiting'>

  const step = computed<SetupStep>(() => {
    const status = props.status
    if (!status) return 'connect'
    if (status.insightState !== 'waiting') return status.insightState
    if (status.isImporting) return 'importing'
    if (status.importState === 'failed') return 'import_failed'
    return status.hasIntegration ? 'empty' : 'connect'
  })

  const TEXT_KEYS: Record<SetupStep, string> = {
    connect: 'setup_progress_connect',
    importing: 'setup_progress_importing',
    import_failed: 'setup_progress_failed',
    empty: 'setup_progress_empty',
    needs_workouts: 'setup_insight_needs_workouts',
    available: 'setup_insight_available',
    running: 'setup_progress_analysis',
    failed: 'setup_insight_failed',
    off: 'setup_insight_off',
    ready: 'setup_progress_insight_ready'
  }

  const headline = computed(() => t.value(`${TEXT_KEYS[step.value]}_title`))
  const description = computed(() => t.value(`${TEXT_KEYS[step.value]}_desc`))

  /** Without any data the card as a whole already says that the import failed. */
  const failedNames = computed(() =>
    step.value === 'import_failed'
      ? ''
      : (props.status?.failedProviders ?? []).map(getSourceName).join(', ')
  )

  const coachingStore = useCoachingStore()

  const action = computed(() => {
    // Only the athlete can start it, because it uses their quota.
    const isInsightStart = step.value === 'available' || step.value === 'failed'
    if (isInsightStart && coachingStore.isCoachingMode) return null
    switch (step.value) {
      case 'import_failed':
        return {
          label: 'setup_progress_retry_sync',
          icon: 'i-ph-arrows-clockwise-bold',
          run: () => emit('sync')
        }
      case 'available':
        return {
          label: 'setup_insight_start',
          icon: undefined,
          run: () => emit('start-insight', false)
        }
      case 'failed':
        return {
          label: 'setup_insight_retry',
          icon: 'i-ph-arrows-clockwise-bold',
          run: () => emit('start-insight', true)
        }
      case 'ready':
        return {
          label: 'setup_progress_view_insight',
          icon: undefined,
          run: () => emit('complete')
        }
      default:
        return null
    }
  })

  const link = computed(() => {
    if (step.value === 'off') return { label: 'setup_insight_open_ai_settings', to: '/settings/ai' }
    if (step.value === 'connect' || step.value === 'empty' || step.value === 'needs_workouts') {
      return { label: 'setup_progress_connect_apps', to: '/settings/apps' }
    }
    return null
  })
</script>
