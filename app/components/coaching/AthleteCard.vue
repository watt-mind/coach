<template>
  <UCard
    data-mouse-shortcut
    class="flex flex-col h-full transition-all overflow-hidden group"
    :class="{
      'hover:ring-2 hover:ring-primary cursor-pointer': canInteract,
      'opacity-80 grayscale-[0.5]': !canInteract
    }"
    :ui="mobileListCardUi"
    @click="
      () => {
        canInteract ? $emit('view', athlete) : null
      }
    "
  >
    <template #header>
      <div class="flex items-start justify-between">
        <div class="flex items-center gap-3 min-w-0">
          <UAvatar :src="athlete.image" :alt="athlete.name" size="lg" class="ring-2 ring-default" />
          <div class="min-w-0">
            <h2
              class="line-clamp-2 break-words text-sm font-semibold text-highlighted transition-colors"
              :class="{ 'group-hover:text-primary': canInteract }"
            >
              {{ athlete.name }}
            </h2>
            <p v-if="!athlete.isMasked" class="text-xs text-muted truncate">
              {{ athlete.email }}
            </p>
            <p v-else class="text-xs font-medium text-muted mt-0.5">
              {{ t('athlete_card_teammate') }}
            </p>
          </div>
        </div>

        <div class="flex shrink-0 items-start gap-1">
          <div v-if="!athlete.isMasked" class="flex flex-col items-end gap-1">
            <UBadge
              v-if="athlete.recommendations?.length"
              :color="getRecommendationColor(athlete.recommendations[0].recommendation)"
              size="xs"
              variant="subtle"
              class="font-semibold"
            >
              {{ getRecommendationLabel(athlete.recommendations[0].recommendation) }}
            </UBadge>
            <p v-if="athlete.profileLastUpdated" class="text-2xs text-muted font-medium">
              {{ formatRelativeTime(athlete.profileLastUpdated) }}
            </p>
          </div>
          <div v-else>
            <UIcon name="i-ph-lock-simple-bold" class="w-4 h-4 text-dimmed" />
          </div>
          <!-- What the page adds to a card, such as a menu. Its clicks don't open the athlete. -->
          <div v-if="$slots.actions" @click.stop>
            <slot name="actions" />
          </div>
        </div>
      </div>
    </template>

    <div class="space-y-4">
      <!-- 1. Primary Metrics Grid -->
      <div class="grid grid-cols-3 gap-2">
        <div class="text-center">
          <p class="text-xs text-muted font-medium mb-0.5">
            {{ t('athlete_card_fitness') }}
          </p>
          <p
            class="text-lg font-semibold leading-tight"
            :class="!athlete.isMasked && currentCTL != null ? 'text-highlighted' : 'text-muted'"
          >
            {{ !athlete.isMasked && currentCTL != null ? Math.round(currentCTL) : '–' }}
          </p>
          <p class="text-2xs text-muted">CTL</p>
        </div>
        <div class="text-center">
          <p class="text-xs text-muted font-medium mb-0.5">
            {{ t('athlete_card_form') }}
          </p>
          <p
            v-if="!athlete.isMasked"
            class="text-lg font-semibold leading-tight"
            :class="getTSBColor(currentTSB)"
          >
            {{ currentTSB !== null ? Math.round(currentTSB) : '–' }}
          </p>
          <p v-else class="text-lg font-semibold text-muted leading-tight">–</p>
          <p class="text-2xs text-muted">TSB</p>
        </div>
        <div class="text-center">
          <p class="text-xs text-muted font-medium mb-0.5">
            {{ t('athlete_card_compliance') }}
          </p>
          <p v-if="canInteract && hasNoPlan" class="text-sm leading-6 text-muted">
            {{ t('athlete_card_no_plan') }}
          </p>
          <template v-else-if="canInteract">
            <p
              class="text-lg font-semibold leading-tight"
              :class="
                adherence7d == null
                  ? 'text-muted'
                  : adherence7d >= 80
                    ? 'text-success'
                    : 'text-warning'
              "
            >
              {{ adherence7d != null ? `${adherence7d}%` : '–' }}
            </p>
            <p v-if="athlete.stats?.plannedCount" class="text-2xs text-muted">
              {{ athlete.stats.completedCount ?? 0 }}/{{ athlete.stats.plannedCount }}
            </p>
          </template>
          <p v-else class="text-lg font-semibold text-muted leading-tight">–</p>
        </div>
      </div>

      <!-- 2. Sparkline (Fitness Trend) -->
      <div v-if="!athlete.isMasked" class="h-16 w-full px-1 relative">
        <LineChart v-if="chartData" :data="chartData" :options="chartOptions" />
        <div v-else class="h-full flex items-center justify-center text-2xs text-muted">
          {{ t('athlete_card_no_trend') }}
        </div>
        <!-- Alert Pulse -->
        <div
          v-if="isOvertrained || isSlacking"
          class="absolute top-0 right-0 w-2 h-2 rounded-full bg-error animate-ping"
          role="img"
          :aria-label="
            isOvertrained ? t('athlete_card_fatigue_alert') : t('athlete_card_compliance_alert')
          "
          :title="
            isOvertrained ? t('athlete_card_fatigue_alert') : t('athlete_card_compliance_alert')
          "
        />
      </div>
      <div
        v-else
        class="h-16 w-full bg-muted rounded-lg border border-dashed border-default flex items-center justify-center"
      >
        <UIcon name="i-ph-eye-slash-bold" class="w-5 h-5 text-dimmed" />
      </div>

      <!-- 3. Training Preview -->
      <div class="space-y-2 pt-2 border-t border-default">
        <div class="flex items-center justify-between text-xs">
          <span class="font-semibold text-muted">{{ t('athlete_card_next_session') }}</span>
          <span v-if="nextWorkout && !athlete.isMasked" class="text-muted font-medium">{{
            formatDate(nextWorkout.date)
          }}</span>
        </div>

        <div v-if="nextWorkout && !athlete.isMasked" class="flex items-center gap-2">
          <UiSportIcon :type="nextWorkout.type" size="sm" />
          <span class="text-xs font-semibold truncate text-default">
            {{ nextWorkout.title }}
          </span>
          <UBadge
            v-if="nextWorkout.tss"
            size="xs"
            color="neutral"
            variant="soft"
            class="ml-auto text-2xs"
          >
            {{ Math.round(nextWorkout.tss) }} TSS
          </UBadge>
        </div>
        <div v-else-if="athlete.isMasked" class="text-2xs text-muted py-1 flex items-center gap-1">
          <UIcon name="i-ph-lock-simple-bold" class="w-3 h-3" />
          {{ t('athlete_card_private') }}
        </div>
        <div v-else class="text-2xs text-muted py-1">
          {{ t('athlete_card_no_upcoming') }}
        </div>

        <!-- Next Major Event -->
        <div
          v-if="nextEvent && !athlete.isMasked"
          class="flex items-center gap-2 mt-2 px-1 text-warning"
        >
          <UIcon name="i-ph-flag-bold" class="w-3.5 h-3.5" />
          <span class="text-xs font-semibold">
            {{ t('athlete_card_days_to', { count: daysToEvent, title: nextEvent.title }) }}
          </span>
        </div>
      </div>
    </div>

    <template #footer>
      <div class="flex gap-2">
        <UButton
          class="min-h-11 flex-1 justify-center sm:min-h-0"
          :label="
            athlete.isMasked
              ? t('athlete_card_private')
              : athlete.canViewDetails === false
                ? t('athlete_card_not_yours')
                : t('athlete_card_analyze')
          "
          :icon="
            athlete.isMasked || athlete.canViewDetails === false
              ? 'i-ph-lock-simple-bold'
              : 'i-ph-chart-bar-bold'
          "
          :variant="canInteract ? 'outline' : 'ghost'"
          color="neutral"
          size="sm"
          :disabled="!canInteract"
          @click.stop="
            () => {
              if (canInteract) $emit('view', athlete)
            }
          "
        />
        <UTooltip v-if="canInteract" :text="t('athlete_card_ask_ai')">
          <UButton
            :aria-label="t('athlete_card_ask_ai')"
            color="neutral"
            variant="ghost"
            icon="i-ph-chat-circle-dots-bold"
            size="sm"
            class="min-h-11 min-w-11 justify-center sm:min-h-0 sm:min-w-0"
            @click.stop="$emit('message', athlete)"
          />
        </UTooltip>
        <UTooltip v-if="canInteract" :text="actAsLabel">
          <UButton
            color="neutral"
            variant="ghost"
            icon="i-ph-eye-bold"
            size="sm"
            class="min-h-11 sm:min-h-0"
            :label="t('athlete_card_act_as')"
            :aria-label="actAsLabel"
            :title="actAsLabel"
            @click.stop="$emit('act-as', athlete)"
          />
        </UTooltip>
      </div>
      <p
        v-if="athlete.canViewDetails === false && !athlete.isMasked"
        class="mt-2 text-2xs text-muted text-center leading-snug"
      >
        {{ t('athlete_card_connect_hint') }}
      </p>
    </template>
  </UCard>
</template>

<script setup lang="ts">
  import { chartAlpha, chartColors } from '~/utils/chart-colors'
  import { Line as LineChart } from 'vue-chartjs'
  import {
    Chart as ChartJS,
    CategoryScale,
    LinearScale,
    PointElement,
    LineElement,
    Tooltip,
    Filler
  } from 'chart.js'
  import { useTranslate } from '@tolgee/vue'
  import { mobileListCardUi } from '~/utils/mobile-surface-ui'

  ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Tooltip, Filler)

  const props = defineProps<{
    athlete: any
  }>()

  defineEmits(['view', 'message', 'act-as'])

  const { t } = useTranslate('coaching')

  // Named for screen readers and on hover/long-press: the bare eye icon gave no
  // hint that it switches the whole app to the athlete's identity (CW-541).
  // Same fallback chain the three trigger sites use. `?? ''` produced the
  // accessible name "View the app as " — with a trailing space and no subject —
  // for an athlete with no name set, which is exactly the case a screen-reader
  // user cannot recover from.
  const actAsLabel = computed(() =>
    t.value('athlete_card_act_as_aria', {
      name: props.athlete?.name || props.athlete?.email || t.value('team_role_athlete')
    })
  )

  const currentWellness = computed(() => props.athlete.wellness?.[0] || null)
  const canInteract = computed(
    () => !props.athlete.isMasked && props.athlete.canViewDetails !== false
  )
  const adherence7d = computed(() => props.athlete.stats?.adherence7d ?? null)
  // Only stats that came with the athlete can say that nothing was planned.
  const hasNoPlan = computed(
    () =>
      Boolean(props.athlete.stats) &&
      !props.athlete.stats.plannedCount &&
      !props.athlete.stats.openTodayCount
  )
  const performanceSummary = computed(() => props.athlete.performanceSummary || null)
  const currentCTL = computed(
    () => performanceSummary.value?.currentCTL ?? currentWellness.value?.ctl ?? null
  )
  const currentTSB = computed(() => {
    if (
      performanceSummary.value?.currentTSB !== undefined &&
      performanceSummary.value?.currentTSB !== null
    ) {
      return performanceSummary.value.currentTSB
    }
    if (!currentWellness.value) return null
    if (currentWellness.value.ctl == null || currentWellness.value.atl == null) return null
    return currentWellness.value.ctl - currentWellness.value.atl
  })

  const nextWorkout = computed(() => props.athlete.plannedWorkouts?.[0] || null)
  const nextEvent = computed(() => props.athlete.events?.[0] || null)

  const daysToEvent = computed(() => {
    if (!nextEvent.value) return 0
    const diff = new Date(nextEvent.value.date).getTime() - new Date().getTime()
    return Math.max(0, Math.ceil(diff / (1000 * 60 * 60 * 24)))
  })

  // Alert Logic
  const isOvertrained = computed(() => currentTSB.value !== null && currentTSB.value < -25)
  const isSlacking = computed(() => {
    const adherence = props.athlete.stats?.adherence7d
    return adherence != null && adherence < 60
  })

  const getTSBColor = (tsb: number | null) => {
    if (tsb === null) return 'text-muted'
    if (tsb > 5) return 'text-success'
    if (tsb < -20) return 'text-error'
    return 'text-highlighted'
  }

  const getRecommendationColor = (rec: string) => {
    const colors: Record<string, any> = {
      proceed: 'success',
      modify: 'warning',
      reduce_intensity: 'warning',
      rest: 'error'
    }
    return colors[rec] || 'neutral'
  }

  const getRecommendationLabel = (rec: string) => {
    const labels: Record<string, string> = {
      proceed: 'status_rec_optimal',
      modify: 'status_rec_caution',
      reduce_intensity: 'status_rec_overreach',
      rest: 'status_rec_recover'
    }
    return labels[rec] ? t.value(labels[rec]) : rec
  }

  const { formatLocalizedDate } = useLocalizedDate()
  const { formatRelative: formatRelativeTime } = useCoachingRelativeTime()

  const formatDate = (date: string) =>
    formatLocalizedDate(date, { month: 'short', day: 'numeric', timeZone: 'UTC' })

  // Chart Logic
  const chartData = computed(() => {
    const history =
      props.athlete.stats?.wellnessHistory ||
      [...(props.athlete.wellness || [])].filter((entry: any) => entry.ctl != null).reverse()
    if (history.length < 2) return null

    return {
      labels: history.map((w: any) => w.date),
      datasets: [
        {
          label: t.value('athlete_card_fitness'),
          data: history.map((w: any) => w.ctl),
          borderColor: chartColors.blue,
          backgroundColor: chartAlpha('blue', 0.1),
          borderWidth: 2,
          pointRadius: 0,
          tension: 0.4,
          fill: true
        }
      ]
    }
  })

  const chartOptions = {
    responsive: true,
    maintainAspectRatio: false,
    interaction: {
      intersect: false,
      mode: 'index' as const
    },
    plugins: {
      legend: { display: false },
      tooltip: {
        enabled: true,
        padding: 8,
        titleFont: { size: 10 },
        bodyFont: { size: 12, weight: 600 },
        callbacks: {
          label: (context: any) =>
            t.value('athlete_card_fitness_tooltip', { value: Math.round(context.raw) }),
          title: (context: any) => {
            return formatDate(context[0].label)
          }
        }
      }
    },
    scales: {
      x: { display: false },
      y: { display: false }
    }
  }
</script>
