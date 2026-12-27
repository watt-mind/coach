<template>
  <section class="rounded-xl border border-default bg-default p-4 sm:p-5">
    <USkeleton v-if="loading" class="h-44 w-full" />

    <template v-else-if="latest">
      <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 class="text-base font-semibold text-highlighted">
          {{ heading }}
        </h2>
        <UButton
          v-if="status"
          :color="statusColor"
          variant="subtle"
          size="xs"
          trailing-icon="i-ph-info-bold"
          class="shrink-0 whitespace-nowrap"
          @click="showStatusModal = true"
        >
          {{ statusLabel }}
        </UButton>
      </div>

      <p v-if="hrv" class="mt-2 text-2xl font-semibold tabular-nums text-highlighted sm:text-3xl">
        {{
          usual
            ? t('today_hrv', { value: hrv, usual: Math.round(usual.mean) })
            : t('today_hrv_only', { value: hrv })
        }}
      </p>

      <p v-if="explanation" class="mt-1 max-w-prose text-base text-toned">
        {{ explanation }}
      </p>
      <p v-else-if="hrv && !usual" class="mt-1 max-w-prose text-base text-toned">
        {{
          t('today_not_enough', {
            count: hrvWindow.length,
            min: minimumBaselineReadings(baselineDays)
          })
        }}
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
            {{ formatNumber(latest.sleepHours, 1) }}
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

    <div class="mt-3 flex flex-wrap gap-2">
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
  import { minimumBaselineReadings } from '~/utils/recovery-baseline'

  const props = defineProps<{
    /** Every loaded record, at least as far back as the baseline window. */
    wellness: any[]
    loading: boolean
    baselineDays: number
    deviations: number
  }>()

  defineEmits<{ log: [] }>()

  const { t } = useTranslate('fitness')
  const { formatLocalizedDate } = useLocalizedDate()

  const showStatusModal = ref(false)

  const { latest, isFromToday, hrv, hrvWindow, usual, usualRhr, status, statusColor } =
    useRecoveryReading(() => props)

  const heading = computed(() => {
    if (isFromToday.value) return t.value('today_title')
    return t.value('today_latest', {
      date: formatLocalizedDate(latest.value.date, {
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC'
      })
    })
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
