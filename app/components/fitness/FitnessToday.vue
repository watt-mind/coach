<template>
  <section class="rounded-xl border border-default bg-default p-4 sm:p-5">
    <USkeleton v-if="loading" class="h-44 w-full" />

    <template v-else-if="latest">
      <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 class="text-base font-semibold text-highlighted">
          <NuxtLink v-if="compact" to="/fitness" class="hover:text-primary">{{ heading }}</NuxtLink>
          <template v-else>{{ heading }}</template>
        </h2>
        <UButton
          v-if="status"
          :color="statusColor"
          variant="subtle"
          size="xs"
          trailing-icon="i-ph-info-bold"
          class="shrink-0 whitespace-nowrap font-semibold"
          @click="showStatusModal = true"
        >
          {{ statusLabel }}
        </UButton>
      </div>

      <p
        v-if="hrv"
        class="mt-2 text-2xl font-semibold tabular-nums text-highlighted"
        :class="{ 'sm:text-3xl': !compact }"
      >
        {{
          usual
            ? t('today_hrv', { value: hrv, usual: Math.round(usual.mean) })
            : t('today_hrv_only', { value: hrv })
        }}
      </p>

      <p v-if="explanation && !compact" class="mt-1 max-w-prose text-base text-toned">
        {{ explanation }}
      </p>
      <p v-else-if="hrv && !usual" class="mt-1 max-w-prose text-base text-toned">
        {{ t('today_not_enough', { count: hrvWindow.length, min: MIN_BASELINE_READINGS }) }}
      </p>
      <p v-if="usual" class="mt-1 text-sm text-muted">
        {{
          t('today_range', {
            low: Math.round(usual.low),
            high: Math.round(usual.high),
            count: hrvWindow.length
          })
        }}
      </p>

      <dl class="mt-4 flex flex-wrap gap-x-10 gap-y-3 border-t border-default pt-4">
        <div v-if="latest.restingHr">
          <dt class="text-sm text-muted">{{ t('chart_label_rhr') }}</dt>
          <dd class="text-2xl font-semibold tabular-nums text-highlighted">
            {{ Math.round(latest.restingHr) }}
            <span class="text-sm font-normal text-muted">
              bpm
              <template v-if="usualRhr">· {{ t('today_usual', { value: usualRhr }) }}</template>
            </span>
          </dd>
        </div>
        <div v-if="latest.sleepHours">
          <dt class="text-sm text-muted">{{ t('chart_label_sleep') }}</dt>
          <dd class="text-2xl font-semibold tabular-nums text-highlighted">
            {{ latest.sleepHours.toFixed(1) }}
            <span class="text-sm font-normal text-muted">h</span>
          </dd>
        </div>
      </dl>

      <FitnessRecoveryStatusModal
        v-if="status && usual && hrv"
        v-model:open="showStatusModal"
        :status="status"
        :status-color="statusColor"
        :baseline-days="baselineDays"
        :hrv="hrv"
        :baseline="Math.round(usual.mean)"
      />
    </template>

    <template v-else>
      <p class="max-w-prose text-base text-toned">{{ t('today_empty') }}</p>
      <UButton to="/settings/apps" color="neutral" variant="outline" size="sm" class="mt-3">
        {{ t('today_connect') }}
      </UButton>
    </template>

    <div v-if="!compact" class="mt-3 flex flex-wrap gap-2">
      <UButton
        to="/dashboard?focus=checkin"
        color="neutral"
        variant="outline"
        size="sm"
        icon="i-ph-clipboard-text-bold"
      >
        {{ t('today_check_in') }}
      </UButton>
      <UButton
        color="neutral"
        variant="ghost"
        size="sm"
        icon="i-ph-plus-bold"
        @click="$emit('log')"
      >
        {{ t('recovery_log_event') }}
      </UButton>
    </div>
  </section>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import FitnessRecoveryStatusModal from '~/components/fitness/FitnessRecoveryStatusModal.vue'
  import { MIN_BASELINE_READINGS, recoveryStatus, usualRange } from '~/utils/recovery-baseline'

  const props = defineProps<{
    /** Every loaded record, at least as far back as the baseline window. */
    wellness: any[]
    loading: boolean
    baselineDays: number
    deviations: number
    /** The short form on the Today page, where the check-in has its own button. */
    compact?: boolean
  }>()

  defineEmits<{ log: [] }>()

  const { t } = useTranslate('fitness')
  const { formatLocalizedDate } = useLocalizedDate()
  const { getUserLocalDate } = useFormat()

  const showStatusModal = ref(false)

  const records = computed(() =>
    [...props.wellness]
      .filter((w) => w.hrv || w.restingHr || w.sleepHours)
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
  )
  // The last day with a heart reading; sleep alone does not say how recovered you are.
  const latest = computed(
    () => records.value.findLast((w) => w.hrv || w.restingHr) ?? records.value.at(-1) ?? null
  )

  const heading = computed(() => {
    const day = new Date(latest.value.date).toISOString().slice(0, 10)
    if (day === getUserLocalDate().toISOString().slice(0, 10)) return t.value('today_title')
    return t.value('today_latest', {
      date: formatLocalizedDate(latest.value.date, {
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC'
      })
    })
  })

  function lastReadings(key: 'hrv' | 'restingHr'): number[] {
    return records.value
      .filter((w) => w[key] && w.date <= latest.value.date)
      .slice(-props.baselineDays)
      .map((w) => w[key])
  }

  const hrv = computed(() => (latest.value?.hrv ? Math.round(latest.value.hrv) : null))
  const hrvWindow = computed(() => (latest.value ? lastReadings('hrv') : []))
  const usual = computed(() =>
    hrv.value && hrvWindow.value.length >= MIN_BASELINE_READINGS
      ? usualRange(hrvWindow.value, props.deviations)
      : null
  )
  const usualRhr = computed(() => {
    const values = latest.value ? lastReadings('restingHr') : []
    return values.length >= MIN_BASELINE_READINGS ? Math.round(usualRange(values).mean) : null
  })

  const status = computed(() =>
    usual.value ? recoveryStatus(latest.value.hrv, usual.value) : null
  )
  const statusColor = computed(() => {
    if (status.value === 'Optimal') return 'success'
    return status.value === 'Strained' ? 'error' : 'neutral'
  })
  const statusLabel = computed(() =>
    status.value ? t.value(`status_${status.value.toLowerCase()}`) : ''
  )
  const explanation = computed(() => {
    if (!status.value || !usual.value) return ''
    return t.value(`status_guide_explain_${status.value.toLowerCase()}`, {
      hrv: hrv.value!,
      days: props.baselineDays,
      baseline: Math.round(usual.value.mean)
    })
  })
</script>
