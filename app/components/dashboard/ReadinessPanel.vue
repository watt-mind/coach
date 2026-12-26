<template>
  <section class="space-y-4" data-testid="readiness">
    <div v-if="loading" class="space-y-3">
      <USkeleton class="h-4 w-24" />
      <USkeleton class="h-8 w-48 max-w-full" />
      <USkeleton class="h-14 w-full" />
    </div>

    <div v-else-if="loadFailed" class="space-y-2">
      <p class="pr-6 text-sm text-muted" role="alert">{{ tFitness('status_error_load_failed') }}</p>
      <UButton size="sm" color="neutral" variant="outline" @click="load">
        {{ $t({ key: 'retry', ns: 'common' }) }}
      </UButton>
    </div>

    <template v-else>
      <div>
        <h3 class="text-sm font-medium text-muted">
          {{ trainingAhead && verdict ? t('today_ready_label') : tFitness('today_title') }}
        </h3>
        <p v-if="verdict" class="mt-1 text-2xl font-semibold text-highlighted">
          <UIcon
            v-if="canJudge"
            :name="status === 'Strained' ? 'i-ph-warning-circle-bold' : 'i-ph-check-circle-bold'"
            class="mr-1 inline-block size-6 align-[-0.15em]"
            :class="status === 'Strained' ? 'text-warning' : 'text-success'"
          />
          {{ verdict }}
          <UButton
            v-if="canJudge"
            icon="i-ph-info-bold"
            color="neutral"
            variant="ghost"
            size="xs"
            class="align-middle text-muted"
            :aria-label="tFitness('status_guide_title')"
            @click="showStatusModal = true"
          />
        </p>
        <p v-if="explanation" class="mt-1 max-w-prose text-base text-toned">{{ explanation }}</p>
      </div>

      <div v-if="numbers.length">
        <p v-if="!isFromToday" class="mb-1 text-sm text-muted">{{ latestLabel }}</p>
        <NuxtLink to="/fitness" class="group -mx-2 block rounded-lg px-2 py-1 hover:bg-muted">
          <dl class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,6.5rem),1fr))] gap-3">
            <div v-for="number in numbers" :key="number.label" class="min-w-0">
              <dt class="break-words text-sm text-muted">{{ number.label }}</dt>
              <dd class="text-xl font-semibold tabular-nums text-highlighted">
                <span class="whitespace-nowrap">
                  {{ number.value }}
                  <span class="text-sm font-normal text-muted">{{ number.unit }}</span>
                </span>
                <span v-if="number.usual" class="block text-sm font-normal text-muted">
                  {{ tFitness('today_usual', { value: number.usual }) }}
                </span>
              </dd>
            </div>
          </dl>
        </NuxtLink>
      </div>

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

    <slot />
  </section>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import FitnessRecoveryStatusModal from '~/components/fitness/FitnessRecoveryStatusModal.vue'
  import { MIN_BASELINE_READINGS } from '~/utils/recovery-baseline'

  const props = defineProps<{
    /** Whether a workout is still to come today. If not, the recovery is news, not advice. */
    trainingAhead: boolean
  }>()

  const { t } = useTranslate('dashboard')
  const { t: tFitness } = useTranslate('fitness')
  const { formatLocalizedDate } = useLocalizedDate()
  const { getUserLocalDate } = useFormat()
  const userStore = useUserStore()
  const integrationStore = useIntegrationStore()

  const settings = computed(() => userStore.user?.dashboardSettings?.fitnessCharts?.hrvRhrDual)
  const baselineDays = computed(() => settings.value?.baselineDays || 30)

  const wellness = ref<any[]>([])
  const loading = ref(true)
  const loadFailed = ref(false)
  const showStatusModal = ref(false)

  const { latest, isFromToday, hrv, hrvWindow, usual, usualRhr, status, statusColor } =
    useRecoveryReading(() => ({
      wellness: wellness.value,
      baselineDays: baselineDays.value,
      deviations: settings.value?.stdDevMultiplier || 1
    }))

  /** Yesterday's reading says nothing about today, so it is shown but not judged. */
  const canJudge = computed(() => isFromToday.value && status.value !== null)

  const verdict = computed(() => {
    if (!isFromToday.value) return t.value('today_ready_unknown')
    if (!status.value) return ''
    const key = status.value.toLowerCase()
    return props.trainingAhead ? t.value(`today_ready_${key}`) : tFitness.value(`status_${key}`)
  })

  const explanation = computed(() => {
    if (canJudge.value) {
      if (!props.trainingAhead) return ''
      return tFitness.value(`status_guide_explain_${status.value!.toLowerCase()}`)
    }
    if (!latest.value) return tFitness.value('today_empty')
    if (isFromToday.value && hrv.value && !usual.value) {
      return tFitness.value('today_not_enough', {
        count: hrvWindow.value.length,
        min: MIN_BASELINE_READINGS
      })
    }
    return ''
  })

  const latestLabel = computed(() =>
    tFitness.value('today_latest', {
      date: formatLocalizedDate(latest.value.date, {
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC'
      })
    })
  )

  const numbers = computed(() =>
    [
      hrv.value && {
        label: 'HRV',
        value: hrv.value,
        unit: 'ms',
        usual: usual.value && Math.round(usual.value.mean)
      },
      latest.value?.restingHr && {
        label: tFitness.value('chart_label_rhr'),
        value: Math.round(latest.value.restingHr),
        unit: 'bpm',
        usual: usualRhr.value
      },
      latest.value?.sleepHours && {
        label: tFitness.value('chart_label_sleep'),
        value: formatNumber(latest.value.sleepHours, 1),
        unit: 'h'
      }
    ].filter(Boolean)
  )

  async function load() {
    const endDate = getUserLocalDate()
    const startDate = new Date(endDate)
    startDate.setUTCDate(endDate.getUTCDate() - baselineDays.value)
    try {
      wellness.value = await $fetch<any, string & {}>('/api/wellness', {
        query: { startDate: startDate.toISOString(), endDate: endDate.toISOString() }
      })
      loadFailed.value = false
    } catch (error) {
      // Numbers that are already there stay; without any, a failure must not read as "no data".
      loadFailed.value = !wellness.value.length
      console.error('Failed to load recovery:', error)
    } finally {
      loading.value = false
    }
  }

  onMounted(load)
  watch(useTodayVersion(), () => void load())
  watch(
    () => integrationStore.syncingData,
    (syncing) => {
      if (!syncing) void load()
    }
  )
</script>
