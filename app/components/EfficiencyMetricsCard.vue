<template>
  <div class="efficiency-metrics-card bg-default rounded-xl p-6 border border-default">
    <h3
      v-if="!hideTitle"
      class="text-base font-semibold text-highlighted mb-8 flex items-center gap-2"
    >
      <UIcon name="i-ph-gauge-bold" class="w-4 h-4 text-primary" />
      {{ t('efficiency_title') }}
    </h3>

    <div v-if="hasMetrics" class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
      <!-- Variability Index -->
      <div
        v-if="metrics.variabilityIndex !== null && metrics.variabilityIndex !== undefined"
        data-mouse-shortcut
        class="group -m-3 cursor-pointer rounded-lg p-3 transition-colors hover:bg-muted"
        @click="
          () => {
            emit('open-metric', {
              key: 'Variability Index',
              label: t('efficiency_vi'),
              value: formatNumber(metrics.variabilityIndex, 2),
              rating: getVIRating(metrics.variabilityIndex),
              ratingColor: getVIColor(metrics.variabilityIndex)
            })
          }
        "
      >
        <div class="flex items-center justify-between gap-2 mb-1">
          <UTooltip
            :content="{ side: 'top' }"
            :ui="{ content: 'w-[300px] h-auto whitespace-normal' }"
            arrow
          >
            <button
              type="button"
              class="text-sm text-muted border-b border-dashed border-accented cursor-help"
            >
              {{ t('efficiency_vi') }}
            </button>
            <template #content>
              <div class="text-left text-sm">{{ tt('variability_index') }}</div>
            </template>
          </UTooltip>
          <div class="flex items-center gap-2">
            <UBadge
              :color="getVIColor(metrics.variabilityIndex)"
              variant="soft"
              size="xs"
              class="font-medium"
            >
              {{ getVIRating(metrics.variabilityIndex) }}
            </UBadge>
          </div>
        </div>
        <div class="text-2xl font-semibold text-highlighted tabular-nums tracking-tight">
          {{ formatNumber(metrics.variabilityIndex, 2) }}
        </div>
        <p class="text-xs text-muted mt-1">
          {{ t('efficiency_vi_hint') }}
        </p>
      </div>

      <!-- Efficiency Factor -->
      <div
        v-if="metrics.efficiencyFactor !== null && metrics.efficiencyFactor !== undefined"
        data-mouse-shortcut
        class="group -m-3 cursor-pointer rounded-lg p-3 transition-colors hover:bg-muted"
        @click="
          () => {
            emit('open-metric', {
              key: 'Efficiency Factor',
              label: t('efficiency_ef'),
              value: formatNumber(metrics.efficiencyFactor, 2)
            })
          }
        "
      >
        <div class="flex items-center justify-between gap-2 mb-1">
          <UTooltip
            :content="{ side: 'top' }"
            :ui="{ content: 'w-[300px] h-auto whitespace-normal' }"
            arrow
          >
            <button
              type="button"
              class="text-sm text-muted border-b border-dashed border-accented cursor-help"
            >
              {{ t('efficiency_ef') }}
            </button>
            <template #content>
              <div class="text-left text-sm">{{ tt('efficiency_factor') }}</div>
            </template>
          </UTooltip>
        </div>
        <div class="text-2xl font-semibold text-highlighted tabular-nums tracking-tight">
          {{ formatNumber(metrics.efficiencyFactor, 2) }}
        </div>
        <p class="text-xs text-muted mt-1">
          {{ t('efficiency_ef_hint') }}
        </p>
      </div>

      <!-- Decoupling -->
      <div
        v-if="metrics.decoupling !== null && metrics.decoupling !== undefined"
        data-mouse-shortcut
        class="group -m-3 cursor-pointer rounded-lg p-3 transition-colors hover:bg-muted"
        @click="
          () => {
            emit('open-metric', {
              key: 'Aerobic Decoupling',
              label: t('efficiency_decoupling'),
              value: formatNumber(metrics.decoupling, 1),
              unit: '%',
              rating: getDecouplingRating(metrics.decoupling),
              ratingColor: getDecouplingColor(metrics.decoupling)
            })
          }
        "
      >
        <div class="flex items-center justify-between gap-2 mb-1">
          <UTooltip
            :content="{ side: 'top' }"
            :ui="{ content: 'w-[300px] h-auto whitespace-normal' }"
            arrow
          >
            <button
              type="button"
              class="text-sm text-muted border-b border-dashed border-accented cursor-help"
            >
              {{ t('efficiency_decoupling') }}
            </button>
            <template #content>
              <div class="text-left text-sm">{{ tt('aerobic_decoupling') }}</div>
            </template>
          </UTooltip>
          <div class="flex items-center gap-2">
            <UBadge
              :color="getDecouplingColor(metrics.decoupling)"
              variant="soft"
              size="xs"
              class="font-medium"
            >
              {{ getDecouplingRating(metrics.decoupling) }}
            </UBadge>
          </div>
        </div>
        <div class="text-2xl font-semibold text-highlighted tabular-nums tracking-tight">
          {{ formatNumber(metrics.decoupling, 1)
          }}<span class="text-xs font-medium text-muted">%</span>
        </div>
        <p class="text-xs text-muted mt-1">
          {{ t('efficiency_decoupling_hint') }}
        </p>
      </div>

      <!-- Power/HR Ratio -->
      <div
        v-if="metrics.powerHrRatio !== null && metrics.powerHrRatio !== undefined"
        data-mouse-shortcut
        class="group -m-3 cursor-pointer rounded-lg p-3 transition-colors hover:bg-muted"
        @click="
          () => {
            emit('open-metric', {
              key: 'Power/HR Ratio',
              label: t('efficiency_phr'),
              value: formatNumber(metrics.powerHrRatio, 2)
            })
          }
        "
      >
        <div class="flex items-center justify-between gap-2 mb-1">
          <UTooltip
            :content="{ side: 'top' }"
            :ui="{ content: 'w-[300px] h-auto whitespace-normal' }"
            arrow
          >
            <button
              type="button"
              class="text-sm text-muted border-b border-dashed border-accented cursor-help"
            >
              {{ t('efficiency_phr') }}
            </button>
            <template #content>
              <div class="text-left text-sm">{{ tt('power_hr_ratio') }}</div>
            </template>
          </UTooltip>
        </div>
        <div class="text-2xl font-semibold text-highlighted tabular-nums tracking-tight">
          {{ formatNumber(metrics.powerHrRatio, 2) }}
        </div>
        <p class="text-xs text-muted mt-1">
          {{ t('efficiency_phr_hint') }}
        </p>
      </div>

      <!-- Polarization Index -->
      <div
        v-if="metrics.polarizationIndex !== null && metrics.polarizationIndex !== undefined"
        data-mouse-shortcut
        class="group -m-3 cursor-pointer rounded-lg p-3 transition-colors hover:bg-muted"
        @click="
          () => {
            emit('open-metric', {
              key: 'Polarization Index',
              label: t('efficiency_pi'),
              value: formatNumber(metrics.polarizationIndex, 2)
            })
          }
        "
      >
        <div class="flex items-center justify-between gap-2 mb-1">
          <UTooltip
            :content="{ side: 'top' }"
            :ui="{ content: 'w-[300px] h-auto whitespace-normal' }"
            arrow
          >
            <button
              type="button"
              class="text-sm text-muted border-b border-dashed border-accented cursor-help"
            >
              {{ t('efficiency_pi') }}
            </button>
            <template #content>
              <div class="text-left text-sm">{{ tt('polarization_index') }}</div>
            </template>
          </UTooltip>
        </div>
        <div class="text-2xl font-semibold text-highlighted tabular-nums tracking-tight">
          {{ formatNumber(metrics.polarizationIndex, 2) }}
        </div>
        <p class="text-xs text-muted mt-1">
          {{ t('efficiency_pi_hint') }}
        </p>
      </div>

      <!-- L/R Balance -->
      <div
        v-if="metrics.lrBalance !== null && metrics.lrBalance !== undefined"
        data-mouse-shortcut
        class="group -m-3 cursor-pointer rounded-lg p-3 transition-colors hover:bg-muted"
        @click="
          () => {
            emit('open-metric', {
              key: 'L/R Balance',
              label: t('efficiency_lr'),
              value: formatNumber(metrics.lrBalance, 1),
              unit: '%',
              rating: getLRBalanceRating(metrics.lrBalance),
              ratingColor: getLRBalanceColor(metrics.lrBalance)
            })
          }
        "
      >
        <div class="flex items-center justify-between gap-2 mb-1">
          <UTooltip
            :content="{ side: 'top' }"
            :ui="{ content: 'w-[300px] h-auto whitespace-normal' }"
            arrow
          >
            <button
              type="button"
              class="text-sm text-muted border-b border-dashed border-accented cursor-help"
            >
              {{ t('efficiency_lr') }}
            </button>
            <template #content>
              <div class="text-left text-sm">{{ tt('lr_balance') }}</div>
            </template>
          </UTooltip>
          <div class="flex items-center gap-2">
            <UBadge
              :color="getLRBalanceColor(metrics.lrBalance)"
              variant="soft"
              size="xs"
              class="font-medium"
            >
              {{ getLRBalanceRating(metrics.lrBalance) }}
            </UBadge>
          </div>
        </div>
        <div class="text-2xl font-semibold text-highlighted tabular-nums tracking-tight">
          {{ formatNumber(metrics.lrBalance, 1)
          }}<span class="text-xs font-medium text-muted">%</span>
        </div>
        <p class="text-xs text-muted mt-1">
          {{ t('efficiency_lr_hint') }}
        </p>
      </div>
    </div>

    <div v-else class="text-center py-12">
      <div class="w-16 h-16 bg-muted rounded-full flex items-center justify-center mx-auto mb-4">
        <UIcon name="i-ph-gauge-bold" class="w-8 h-8 text-dimmed opacity-40" />
      </div>
      <p class="text-sm font-semibold text-muted">
        {{ t('efficiency_pending') }}
      </p>
      <p class="text-xs text-muted mt-2 max-w-xs mx-auto font-medium">
        {{ t('efficiency_pending_desc') }}
      </p>
    </div>

    <!-- Info Section -->
    <div v-if="hasMetrics" class="mt-8 border-t border-default pt-5">
      <h4 class="text-sm font-semibold text-highlighted mb-2">
        {{ t('efficiency_method') }}
      </h4>
      <ul class="max-w-prose space-y-2 text-sm text-muted">
        <li v-if="metrics.variabilityIndex != null">
          <span
            ><strong>{{ t('efficiency_method_vi_name') }}</strong>
            {{ t('efficiency_method_vi') }}</span
          >
        </li>
        <li v-if="metrics.efficiencyFactor != null">
          <span
            ><strong>{{ t('efficiency_method_ef_name') }}</strong>
            {{ t('efficiency_method_ef') }}</span
          >
        </li>
        <li v-if="metrics.decoupling != null">
          <span
            ><strong>{{ t('efficiency_method_decoupling_name') }}</strong>
            {{ t('efficiency_method_decoupling') }}</span
          >
        </li>
        <li v-if="metrics.lrBalance != null">
          <span
            ><strong>{{ t('efficiency_method_lr_name') }}</strong>
            {{ t('efficiency_method_lr') }}</span
          >
        </li>
      </ul>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('workout')
  const { t: tt } = useTranslate('workout-tooltips')
  const props = defineProps<{
    /** The section around the card already names it. */
    hideTitle?: boolean
    metrics: {
      variabilityIndex?: number | null
      efficiencyFactor?: number | null
      decoupling?: number | null
      powerHrRatio?: number | null
      polarizationIndex?: number | null
      lrBalance?: number | null
    }
  }>()

  const emit = defineEmits(['open-metric'])

  const hasMetrics = computed(() => {
    return (
      props.metrics.variabilityIndex !== null ||
      props.metrics.efficiencyFactor !== null ||
      props.metrics.decoupling !== null ||
      props.metrics.powerHrRatio !== null ||
      props.metrics.polarizationIndex !== null ||
      props.metrics.lrBalance !== null
    )
  })

  // Variability Index ratings
  function getVIColor(vi: number | null | undefined): 'success' | 'warning' | 'error' | 'neutral' {
    if (vi == null) return 'neutral'
    if (vi <= 1.05) return 'success'
    return 'neutral'
  }

  function getVIRating(vi: number | null | undefined): string {
    if (vi == null) return t.value('rating_na')
    if (vi <= 1.05) return t.value('rating_excellent')
    if (vi <= 1.1) return t.value('rating_good')
    return t.value('rating_variable')
  }

  // Decoupling ratings
  function getDecouplingColor(
    dec: number | null | undefined
  ): 'success' | 'warning' | 'error' | 'neutral' {
    if (dec == null) return 'neutral'
    if (dec <= 5) return 'success'
    if (dec <= 10) return 'neutral'
    return 'warning'
  }

  function getDecouplingRating(dec: number | null | undefined): string {
    if (dec == null) return t.value('rating_na')
    if (dec <= 5) return t.value('rating_excellent')
    if (dec <= 10) return t.value('rating_good')
    return t.value('rating_high')
  }

  // L/R Balance ratings
  function getLRBalanceColor(
    balance: number | null | undefined
  ): 'success' | 'warning' | 'error' | 'neutral' {
    if (balance == null) return 'neutral'
    const deviation = Math.abs(balance - 50)
    if (deviation <= 2) return 'success'
    if (deviation <= 4) return 'neutral'
    return 'warning'
  }

  function getLRBalanceRating(balance: number | null | undefined): string {
    if (balance == null) return t.value('rating_na')
    const deviation = Math.abs(balance - 50)
    if (deviation <= 2) return t.value('rating_balanced')
    if (deviation <= 4) return t.value('rating_fair')
    return t.value('rating_imbalanced')
  }
</script>

<style scoped>
  .efficiency-metrics-card {
    width: 100%;
  }
</style>
