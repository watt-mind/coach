<template>
  <UModal
    v-model:open="isOpen"
    :title="t('status_guide_title')"
    :description="t('status_guide_description')"
  >
    <template #body>
      <div class="space-y-4">
        <UBadge :color="statusColor" variant="subtle" size="md" class="font-semibold">
          {{ statusLabel }}
        </UBadge>

        <!-- Status Interpretation -->
        <div class="space-y-2">
          <h4 class="text-sm font-semibold text-highlighted">{{ t('status_guide_meaning') }}</h4>
          <div :class="statusBgClass">
            <p class="text-sm font-medium leading-relaxed">{{ statusExplanation }}</p>
          </div>
        </div>

        <!-- How to Read the Chart -->
        <div class="space-y-1">
          <h4 class="text-sm font-semibold text-highlighted">
            {{ t('status_guide_how_to_read') }}
          </h4>
          <div class="divide-y divide-default">
            <div class="flex gap-3 py-3">
              <div class="size-2 rounded-full bg-data-blue mt-1.5 shrink-0" />
              <div class="space-y-1">
                <div class="text-sm font-semibold text-highlighted">
                  {{ t('status_guide_hrv_title') }}
                </div>
                <p class="text-xs text-muted leading-normal">{{ t('status_guide_hrv_text') }}</p>
              </div>
            </div>
            <div class="flex gap-3 py-3">
              <div class="size-2 rounded-full border-2 border-muted mt-1.5 shrink-0" />
              <div class="space-y-1">
                <div class="text-sm font-semibold text-highlighted">
                  {{ t('status_guide_rhr_title') }}
                </div>
                <p class="text-xs text-muted leading-normal">{{ t('status_guide_rhr_text') }}</p>
              </div>
            </div>
            <div class="flex gap-3 py-3">
              <div class="size-2 rounded-md bg-accented mt-1.5 shrink-0" />
              <div class="space-y-1">
                <div class="text-sm font-semibold text-highlighted">
                  {{ t('status_guide_range_title') }}
                </div>
                <p class="text-xs text-muted leading-normal">
                  {{ t('status_guide_range_text', { days: baselineDays }) }}
                </p>
              </div>
            </div>
          </div>
        </div>

        <!-- Pro Tip -->
        <div>
          <p class="text-xs font-semibold text-default">{{ t('status_guide_pro_title') }}</p>
          <p class="mt-1 text-xs text-muted">{{ t('status_guide_pro_text') }}</p>
        </div>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('fitness')

  const props = defineProps<{
    status: string
    statusColor: 'error' | 'info' | 'success' | 'primary' | 'secondary' | 'warning' | 'neutral'
    baselineDays: number
    hrv: number
    baseline: number
  }>()

  const isOpen = defineModel<boolean>('open', { default: false })

  const statusBgClass = computed(() => {
    if (props.statusColor === 'success') return 'rounded-lg p-3 bg-success/10 text-success'
    if (props.statusColor === 'error') return 'rounded-lg p-3 bg-error/10 text-error'
    if (props.statusColor === 'warning') return 'rounded-lg p-3 bg-warning/10 text-warning'
    return 'rounded-lg p-3 bg-muted text-default'
  })

  const statusLabel = computed(() => {
    const labels: Record<string, string> = {
      Balanced: t.value('status_balanced'),
      Optimal: t.value('status_optimal'),
      Strained: t.value('status_strained')
    }
    return labels[props.status] || props.status
  })

  const statusExplanation = computed(() => {
    const values = { hrv: props.hrv, days: props.baselineDays, baseline: props.baseline }
    if (props.status === 'Optimal') {
      return t.value('status_guide_explain_optimal', values)
    }
    if (props.status === 'Strained') {
      return t.value('status_guide_explain_strained', values)
    }
    return t.value('status_guide_explain_balanced', values)
  })
</script>
