<template>
  <div class="efficiency-metrics-card bg-default rounded-xl p-6 border border-default">
    <h3
      v-if="!hideTitle"
      class="text-base font-semibold text-highlighted mb-8 flex items-center gap-2"
    >
      <UIcon name="i-ph-gauge-bold" class="w-4 h-4 text-primary" />
      {{ t('efficiency_title') }}
    </h3>

    <div v-if="hasMetrics" class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
      <!-- Variability Index -->
      <div
        v-if="metrics.variabilityIndex !== null && metrics.variabilityIndex !== undefined"
        data-mouse-shortcut
        class="rounded-lg p-3 group cursor-pointer hover:bg-muted transition-colors"
        @click="
          () => {
            emit('open-metric', {
              key: 'Variability Index',
              label: t('efficiency_vi'),
              value: metrics.variabilityIndex!.toFixed(3),
              rating: getVIRating(metrics.variabilityIndex),
              ratingColor: getVIColor(metrics.variabilityIndex)
            })
          }
        "
      >
        <div class="flex items-center justify-between mb-4">
          <UTooltip
            :content="{ side: 'top' }"
            :ui="{ content: 'w-[300px] h-auto whitespace-normal' }"
            arrow
          >
            <button
              type="button"
              class="text-xs font-medium text-muted border-b border-dashed border-accented cursor-help"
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
              class="font-semibold capitalize text-xs"
            >
              {{ getVIRating(metrics.variabilityIndex) }}
            </UBadge>
            <UIcon
              name="i-ph-magnifying-glass-bold"
              class="w-4 h-4 text-dimmed opacity-0 group-hover:opacity-100 transition-opacity"
            />
          </div>
        </div>
        <div class="text-3xl font-semibold text-highlighted tabular-nums tracking-tight">
          {{ metrics.variabilityIndex.toFixed(3) }}
        </div>
        <p class="text-xs text-muted font-medium mt-2">
          {{ t('efficiency_vi_hint') }}
        </p>
      </div>

      <!-- Efficiency Factor -->
      <div
        v-if="metrics.efficiencyFactor !== null && metrics.efficiencyFactor !== undefined"
        data-mouse-shortcut
        class="rounded-lg p-3 group cursor-pointer hover:bg-muted transition-colors"
        @click="
          () => {
            emit('open-metric', {
              key: 'Efficiency Factor',
              label: t('efficiency_ef'),
              value: metrics.efficiencyFactor!.toFixed(2),
              rating: getEFRating(metrics.efficiencyFactor),
              ratingColor: getEFColor(metrics.efficiencyFactor)
            })
          }
        "
      >
        <div class="flex items-center justify-between mb-4">
          <UTooltip
            :content="{ side: 'top' }"
            :ui="{ content: 'w-[300px] h-auto whitespace-normal' }"
            arrow
          >
            <button
              type="button"
              class="text-xs font-medium text-muted border-b border-dashed border-accented cursor-help"
            >
              {{ t('efficiency_ef') }}
            </button>
            <template #content>
              <div class="text-left text-sm">{{ tt('efficiency_factor') }}</div>
            </template>
          </UTooltip>
          <div class="flex items-center gap-2">
            <UBadge
              :color="getEFColor(metrics.efficiencyFactor)"
              variant="soft"
              size="xs"
              class="font-semibold capitalize text-xs"
            >
              {{ getEFRating(metrics.efficiencyFactor) }}
            </UBadge>
            <UIcon
              name="i-ph-magnifying-glass-bold"
              class="w-4 h-4 text-dimmed opacity-0 group-hover:opacity-100 transition-opacity"
            />
          </div>
        </div>
        <div class="text-3xl font-semibold text-highlighted tabular-nums tracking-tight">
          {{ metrics.efficiencyFactor.toFixed(2) }}
        </div>
        <p class="text-xs text-muted font-medium mt-2">
          {{ t('efficiency_ef_hint') }}
        </p>
      </div>

      <!-- Decoupling -->
      <div
        v-if="metrics.decoupling !== null && metrics.decoupling !== undefined"
        data-mouse-shortcut
        class="rounded-lg p-3 group cursor-pointer hover:bg-muted transition-colors"
        @click="
          () => {
            emit('open-metric', {
              key: 'Aerobic Decoupling',
              label: t('efficiency_decoupling'),
              value: metrics.decoupling!.toFixed(1),
              unit: '%',
              rating: getDecouplingRating(metrics.decoupling),
              ratingColor: getDecouplingColor(metrics.decoupling)
            })
          }
        "
      >
        <div class="flex items-center justify-between mb-4">
          <UTooltip
            :content="{ side: 'top' }"
            :ui="{ content: 'w-[300px] h-auto whitespace-normal' }"
            arrow
          >
            <button
              type="button"
              class="text-xs font-medium text-muted border-b border-dashed border-accented cursor-help"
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
              class="font-semibold capitalize text-xs"
            >
              {{ getDecouplingRating(metrics.decoupling) }}
            </UBadge>
            <UIcon
              name="i-ph-magnifying-glass-bold"
              class="w-4 h-4 text-dimmed opacity-0 group-hover:opacity-100 transition-opacity"
            />
          </div>
        </div>
        <div class="text-3xl font-semibold text-highlighted tabular-nums tracking-tight">
          {{ metrics.decoupling.toFixed(1) }}<span class="text-xs font-medium text-muted">%</span>
        </div>
        <p class="text-xs text-muted font-medium mt-2">
          {{ t('efficiency_decoupling_hint') }}
        </p>
      </div>

      <!-- Power/HR Ratio -->
      <div
        v-if="metrics.powerHrRatio !== null && metrics.powerHrRatio !== undefined"
        data-mouse-shortcut
        class="rounded-lg p-3 group cursor-pointer hover:bg-muted transition-colors"
        @click="
          () => {
            emit('open-metric', {
              key: 'Power/HR Ratio',
              label: t('efficiency_phr'),
              value: metrics.powerHrRatio!.toFixed(2)
            })
          }
        "
      >
        <div class="flex items-center justify-between mb-4">
          <UTooltip
            :content="{ side: 'top' }"
            :ui="{ content: 'w-[300px] h-auto whitespace-normal' }"
            arrow
          >
            <button
              type="button"
              class="text-xs font-medium text-muted border-b border-dashed border-accented cursor-help"
            >
              {{ t('efficiency_phr') }}
            </button>
            <template #content>
              <div class="text-left text-sm">{{ tt('power_hr_ratio') }}</div>
            </template>
          </UTooltip>
          <UIcon
            name="i-ph-magnifying-glass-bold"
            class="w-4 h-4 text-dimmed opacity-0 group-hover:opacity-100 transition-opacity"
          />
        </div>
        <div class="text-3xl font-semibold text-highlighted tabular-nums tracking-tight">
          {{ metrics.powerHrRatio.toFixed(2) }}
        </div>
        <p class="text-xs text-muted font-medium mt-2">
          {{ t('efficiency_phr_hint') }}
        </p>
      </div>

      <!-- Polarization Index -->
      <div
        v-if="metrics.polarizationIndex !== null && metrics.polarizationIndex !== undefined"
        data-mouse-shortcut
        class="rounded-lg p-3 group cursor-pointer hover:bg-muted transition-colors"
        @click="
          () => {
            emit('open-metric', {
              key: 'Polarization Index',
              label: t('efficiency_pi'),
              value: metrics.polarizationIndex!.toFixed(2)
            })
          }
        "
      >
        <div class="flex items-center justify-between mb-4">
          <UTooltip
            :content="{ side: 'top' }"
            :ui="{ content: 'w-[300px] h-auto whitespace-normal' }"
            arrow
          >
            <button
              type="button"
              class="text-xs font-medium text-muted border-b border-dashed border-accented cursor-help"
            >
              {{ t('efficiency_pi') }}
            </button>
            <template #content>
              <div class="text-left text-sm">{{ tt('polarization_index') }}</div>
            </template>
          </UTooltip>
          <UIcon
            name="i-ph-magnifying-glass-bold"
            class="w-4 h-4 text-dimmed opacity-0 group-hover:opacity-100 transition-opacity"
          />
        </div>
        <div class="text-3xl font-semibold text-highlighted tabular-nums tracking-tight">
          {{ metrics.polarizationIndex.toFixed(2) }}
        </div>
        <p class="text-xs text-muted font-medium mt-2">
          {{ t('efficiency_pi_hint') }}
        </p>
      </div>

      <!-- L/R Balance -->
      <div
        v-if="metrics.lrBalance !== null && metrics.lrBalance !== undefined"
        data-mouse-shortcut
        class="rounded-lg p-3 group cursor-pointer hover:bg-muted transition-colors"
        @click="
          () => {
            emit('open-metric', {
              key: 'L/R Balance',
              label: t('efficiency_lr'),
              value: metrics.lrBalance!.toFixed(1),
              unit: '%',
              rating: getLRBalanceRating(metrics.lrBalance),
              ratingColor: getLRBalanceColor(metrics.lrBalance)
            })
          }
        "
      >
        <div class="flex items-center justify-between mb-4">
          <UTooltip
            :content="{ side: 'top' }"
            :ui="{ content: 'w-[300px] h-auto whitespace-normal' }"
            arrow
          >
            <button
              type="button"
              class="text-xs font-medium text-muted border-b border-dashed border-accented cursor-help"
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
              class="font-semibold capitalize text-xs"
            >
              {{ getLRBalanceRating(metrics.lrBalance) }}
            </UBadge>
            <UIcon
              name="i-ph-magnifying-glass-bold"
              class="w-4 h-4 text-dimmed opacity-0 group-hover:opacity-100 transition-opacity"
            />
          </div>
        </div>
        <div class="text-3xl font-semibold text-highlighted tabular-nums tracking-tight">
          {{ metrics.lrBalance.toFixed(1) }}<span class="text-xs font-medium text-muted">%</span>
        </div>
        <p class="text-xs text-muted font-medium mt-2">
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
    <div v-if="hasMetrics" class="mt-8">
      <h4 class="text-sm font-semibold text-default mb-4">
        {{ t('efficiency_method') }}
      </h4>
      <ul class="text-xs font-medium text-default space-y-3">
        <li class="flex gap-2">
          <span class="font-semibold text-dimmed">01</span>
          <span
            ><strong>{{ t('efficiency_method_vi_name') }}</strong>
            {{ t('efficiency_method_vi') }}</span
          >
        </li>
        <li class="flex gap-2">
          <span class="font-semibold text-dimmed">02</span>
          <span
            ><strong>{{ t('efficiency_method_ef_name') }}</strong>
            {{ t('efficiency_method_ef') }}</span
          >
        </li>
        <li class="flex gap-2">
          <span class="font-semibold text-dimmed">03</span>
          <span
            ><strong>{{ t('efficiency_method_decoupling_name') }}</strong>
            {{ t('efficiency_method_decoupling') }}</span
          >
        </li>
        <li class="flex gap-2">
          <span class="font-semibold text-dimmed">04</span>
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
    if (vi <= 1.1) return 'warning'
    return 'error'
  }

  function getVIRating(vi: number | null | undefined): string {
    if (vi == null) return t.value('rating_na')
    if (vi <= 1.05) return t.value('rating_excellent')
    if (vi <= 1.1) return t.value('rating_good')
    return t.value('rating_variable')
  }

  // Efficiency Factor ratings (rough guidelines)
  function getEFColor(ef: number | null | undefined): 'success' | 'warning' | 'error' | 'neutral' {
    if (ef == null) return 'neutral'
    if (ef >= 2.0) return 'success'
    if (ef >= 1.5) return 'warning'
    return 'error'
  }

  function getEFRating(ef: number | null | undefined): string {
    if (ef == null) return t.value('rating_na')
    if (ef >= 2.0) return t.value('rating_excellent')
    if (ef >= 1.5) return t.value('rating_good')
    return t.value('rating_fair')
  }

  // Decoupling ratings
  function getDecouplingColor(
    dec: number | null | undefined
  ): 'success' | 'warning' | 'error' | 'neutral' {
    if (dec == null) return 'neutral'
    if (dec <= 5) return 'success'
    if (dec <= 10) return 'warning'
    return 'error'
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
    if (deviation <= 4) return 'warning'
    return 'error'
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
