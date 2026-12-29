<template>
  <div class="bg-default rounded-xl p-6 border border-default">
    <!-- Loading State -->
    <div v-if="loading" class="flex flex-col items-center justify-center py-12">
      <div class="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-primary mb-4" />
      <p class="text-xs font-medium text-muted">
        {{ t('advanced_loading') }}
      </p>
    </div>

    <div v-else-if="hasFailed" class="flex flex-col items-center gap-3 py-6">
      <p class="text-sm text-muted text-center">{{ t('advanced_load_failed') }}</p>
      <UButton
        color="neutral"
        variant="outline"
        size="sm"
        icon="i-ph-arrows-clockwise-bold"
        @click="fetchData()"
      >
        {{ $t({ key: 'retry', ns: 'common' }) }}
      </UButton>
    </div>

    <p v-else-if="data && !data.advanced" class="text-sm text-muted">
      {{ t('zone_no_streams') }}
    </p>

    <!-- Data Display -->
    <div v-else-if="data && data.advanced" class="space-y-6">
      <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-x-8 gap-y-8">
        <!-- 1. Aerobic Decoupling (Drift) & EF Decay -->
        <div
          data-mouse-shortcut
          class="group -m-3 cursor-pointer rounded-lg p-3 transition-colors hover:bg-muted"
          @click="
            () => {
              data.advanced.decoupling !== null &&
                emit('open-metric', {
                  key: 'Aerobic Decoupling',
                  label: t('advanced_decoupling'),
                  value: formatNumber(data.advanced.decoupling, 1),
                  unit: '%'
                })
            }
          "
        >
          <div class="flex items-center justify-between gap-2 mb-1">
            <h3 class="text-sm font-semibold text-highlighted">
              <button type="button" class="text-left" :disabled="data.advanced.decoupling === null">
                {{ t('advanced_decoupling') }}
              </button>
            </h3>
            <div class="flex items-center gap-2">
              <UPopover mode="hover">
                <button
                  type="button"
                  class="flex"
                  :aria-label="t('advanced_decoupling_info')"
                  @click.stop
                >
                  <UIcon name="i-ph-info-bold" class="w-4 h-4 text-dimmed cursor-help" />
                </button>
                <template #content>
                  <div class="p-3 text-sm leading-relaxed max-w-xs">
                    {{ t('advanced_decoupling_info') }}
                  </div>
                </template>
              </UPopover>
            </div>
          </div>

          <div v-if="data.advanced.decoupling !== null">
            <div class="text-2xl font-semibold text-highlighted tracking-tight">
              {{ formatNumber(data.advanced.decoupling || 0, 1) }}%
            </div>
            <div class="text-xs font-medium mt-1">
              <span v-if="data.advanced.decoupling < 5" class="text-success">{{
                t('advanced_finish_good')
              }}</span>
              <span v-else class="text-warning">{{ t('advanced_finish_drift') }}</span>
            </div>

            <!-- EF Decay Chart -->
            <div
              v-if="data.chartData && data.chartData.ef && data.chartData.ef.length > 0"
              class="mt-3 h-24"
            >
              <Line
                v-if="isChartActive"
                :data="getEfChartData()"
                :options="getSparklineOptions(t('advanced_ef'), 2)"
                :height="80"
                :destroy-delay="0"
              />
            </div>
          </div>
          <div v-else class="text-muted text-xs font-medium py-4">
            {{ t('advanced_decoupling_empty') }}
          </div>
        </div>

        <!-- 2. W' Balance (Anaerobic Battery) -->
        <div
          v-if="hasPower"
          data-mouse-shortcut
          class="group -m-3 cursor-pointer rounded-lg p-3 transition-colors hover:bg-muted"
          @click="
            () => {
              data.advanced.wPrime &&
                emit('open-metric', {
                  key: 'W\' Bal Depletion',
                  label: t('advanced_wprime_depletion'),
                  value: formatNumber(data.advanced.wPrime.maxDepletion / 1000, 1),
                  numericValue: data.advanced.wPrime.maxDepletion,
                  unit: 'kJ'
                })
            }
          "
        >
          <div class="flex items-center justify-between gap-2 mb-1">
            <div class="flex flex-col">
              <h3 class="text-sm font-semibold text-highlighted">
                <button type="button" class="text-left">{{ t('advanced_wprime_title') }}</button>
              </h3>
              <div v-if="data.advanced.ftpUsed" class="text-2xs text-muted font-semibold mt-0.5">
                {{ t('advanced_wprime_model', { ftp: data.advanced.ftpUsed }) }}
              </div>
            </div>
            <div class="flex items-center gap-2">
              <UPopover mode="hover">
                <button
                  type="button"
                  class="flex"
                  :aria-label="t('advanced_wprime_info')"
                  @click.stop
                >
                  <UIcon name="i-ph-info-bold" class="w-4 h-4 text-dimmed cursor-help" />
                </button>
                <template #content>
                  <div class="p-3 text-sm leading-relaxed max-w-xs">
                    {{ t('advanced_wprime_info') }}
                  </div>
                </template>
              </UPopover>
            </div>
          </div>

          <div v-if="data.advanced.wPrime">
            <div class="text-2xl font-semibold text-highlighted tracking-tight tabular-nums">
              {{ formatNumber(data.advanced.wPrime.maxDepletion / 1000, 1) }}
              <span class="text-xs font-medium text-muted">kJ</span>
            </div>
            <div class="text-xs font-medium text-muted mt-1">
              {{ t('advanced_wprime_peak') }}
            </div>

            <!-- W' Balance Chart -->
            <div
              v-if="data.chartData && data.chartData.wPrime && data.chartData.wPrime.length > 0"
              class="mt-3 h-24"
            >
              <Line
                v-if="isChartActive"
                :data="getWPrimeChartData()"
                :options="getSparklineOptions(t('advanced_wprime_balance_j'), 0)"
                :height="80"
                :destroy-delay="0"
              />
            </div>
          </div>
          <div v-else class="text-muted text-xs font-medium py-4">
            {{ t('advanced_wprime_empty') }}
          </div>
        </div>

        <!-- 3. Quadrant Analysis (Pedaling Style) -->
        <div
          v-if="isCycling && hasPower"
          data-mouse-shortcut
          class="group -m-3 cursor-pointer rounded-lg p-3 transition-colors hover:bg-muted"
          @click="
            () => {
              if (!data.advanced.quadrants) return
              void emit('open-metric', {
                key: 'Force / Velocity Profile',
                label: t('advanced_quadrant_title'),
                value: ''
              })
            }
          "
        >
          <div class="flex items-center justify-between gap-2 mb-1">
            <h3 class="text-sm font-semibold text-highlighted">
              <button type="button" class="text-left">{{ t('advanced_quadrant_title') }}</button>
            </h3>
            <div class="flex items-center gap-2">
              <UPopover mode="hover">
                <button
                  type="button"
                  class="flex"
                  :aria-label="t('advanced_quadrant_info')"
                  @click.stop
                >
                  <UIcon name="i-ph-info-bold" class="w-4 h-4 text-dimmed cursor-help" />
                </button>
                <template #content>
                  <div class="p-3 text-sm leading-relaxed max-w-xs">
                    {{ t('advanced_quadrant_info') }}
                  </div>
                </template>
              </UPopover>
            </div>
          </div>

          <div
            v-if="data.advanced.quadrants && data.advanced.quadrants.distribution"
            class="mt-3 space-y-3"
          >
            <!-- Q1: Sprint -->
            <div class="space-y-1.5">
              <div class="flex justify-between text-xs font-semibold">
                <span class="text-muted">{{ t('advanced_quadrant_sprint') }}</span>
                <span class="text-highlighted"
                  >{{ formatNumber(data.advanced.quadrants.distribution.q1 || 0, 1) }}%</span
                >
              </div>
              <div class="w-full bg-accented rounded-full h-1">
                <div
                  class="bg-data-red h-1 rounded-full transition-all duration-1000"
                  :style="{ width: `${data.advanced.quadrants.distribution.q1 || 0}%` }"
                />
              </div>
            </div>

            <!-- Q2: Grind -->
            <div class="space-y-1.5">
              <div class="flex justify-between text-xs font-semibold">
                <span class="text-muted">{{ t('advanced_quadrant_grind') }}</span>
                <span class="text-highlighted"
                  >{{ formatNumber(data.advanced.quadrants.distribution.q2 || 0, 1) }}%</span
                >
              </div>
              <div class="w-full bg-accented rounded-full h-1">
                <div
                  class="bg-data-orange h-1 rounded-full transition-all duration-1000"
                  :style="{ width: `${data.advanced.quadrants.distribution.q2 || 0}%` }"
                />
              </div>
            </div>

            <!-- Q4: Spin -->
            <div class="space-y-1.5">
              <div class="flex justify-between text-xs font-semibold">
                <span class="text-muted">{{ t('advanced_quadrant_spin') }}</span>
                <span class="text-highlighted"
                  >{{ formatNumber(data.advanced.quadrants.distribution.q4 || 0, 1) }}%</span
                >
              </div>
              <div class="w-full bg-accented rounded-full h-1">
                <div
                  class="bg-data-amber h-1 rounded-full transition-all duration-1000"
                  :style="{ width: `${data.advanced.quadrants.distribution.q4 || 0}%` }"
                />
              </div>
            </div>
            <!-- Q3: Recovery -->
            <div class="text-xs font-medium text-muted text-right pt-2">
              {{
                t('advanced_quadrant_recovery', {
                  value: formatNumber(data.advanced.quadrants.distribution.q3 || 0, 1)
                })
              }}
            </div>
          </div>
          <div v-else class="text-muted text-xs font-medium py-4">
            {{ data.advanced.ftpUsed ? t('advanced_quadrant_empty') : t('advanced_wprime_empty') }}
          </div>
        </div>

        <!-- 4. Coasting Analysis -->
        <div
          v-if="isCycling"
          data-mouse-shortcut
          class="group -m-3 cursor-pointer rounded-lg p-3 transition-colors hover:bg-muted"
          @click="
            () => {
              data.advanced.coasting &&
                data.advanced.coasting.percentTime !== null &&
                emit('open-metric', {
                  key: 'Coasting Efficiency',
                  label: t('advanced_coasting_title'),
                  value: formatNumber(data.advanced.coasting.percentTime, 1),
                  unit: '%'
                })
            }
          "
        >
          <div class="flex items-center justify-between gap-2 mb-1">
            <h3 class="text-sm font-semibold text-highlighted">
              <button type="button" class="text-left">{{ t('advanced_coasting_title') }}</button>
            </h3>
            <div class="flex items-center gap-2">
              <UPopover mode="hover">
                <button
                  type="button"
                  class="flex"
                  :aria-label="t('advanced_coasting_info')"
                  @click.stop
                >
                  <UIcon name="i-ph-info-bold" class="w-4 h-4 text-dimmed cursor-help" />
                </button>
                <template #content>
                  <div class="p-3 text-sm leading-relaxed max-w-xs">
                    {{ t('advanced_coasting_info') }}
                  </div>
                </template>
              </UPopover>
            </div>
          </div>

          <div v-if="data.advanced.coasting">
            <div class="flex items-baseline gap-2">
              <span class="text-2xl font-semibold text-highlighted tabular-nums tracking-tight">
                {{ formatDuration(data.advanced.coasting.totalTime) }}
              </span>
              <span class="text-sm font-normal text-muted">
                ({{ formatNumber(data.advanced.coasting.percentTime || 0, 1) }}%)
              </span>
            </div>

            <div class="w-full bg-accented rounded-full h-1 mt-4">
              <div
                class="bg-data-blue h-1 rounded-full transition-all duration-1000"
                :style="{ width: `${Math.min(100, data.advanced.coasting.percentTime || 0)}%` }"
              />
            </div>

            <div class="text-xs font-medium text-muted mt-4">
              {{ t('advanced_coasting_events', { count: data.advanced.coasting.eventCount }) }}
            </div>
          </div>
          <div v-else class="text-muted text-xs font-medium py-4">
            {{ t('advanced_coasting_empty') }}
          </div>
        </div>

        <!-- 5. Matches Burnt -->
        <div
          data-mouse-shortcut
          class="group -m-3 cursor-pointer rounded-lg p-3 transition-colors hover:bg-muted"
          @click="
            () => {
              canCountSurges &&
                emit('open-metric', {
                  key: 'Sustained Surges',
                  label: t('advanced_surges_metric'),
                  value: data.advanced.surges.length
                })
            }
          "
        >
          <div class="flex items-center justify-between gap-2 mb-1">
            <h3 class="text-sm font-semibold text-highlighted">
              <button type="button" class="text-left" :disabled="!canCountSurges">
                {{ t('advanced_surges_title') }}
              </button>
            </h3>
            <div class="flex items-center gap-2">
              <UPopover mode="hover">
                <button
                  type="button"
                  class="flex"
                  :aria-label="t('advanced_surges_info')"
                  @click.stop
                >
                  <UIcon name="i-ph-info-bold" class="w-4 h-4 text-dimmed cursor-help" />
                </button>
                <template #content>
                  <div class="p-3 text-sm leading-relaxed max-w-xs">
                    {{ t('advanced_surges_info') }}
                  </div>
                </template>
              </UPopover>
            </div>
          </div>

          <div v-if="canCountSurges">
            <div class="flex items-baseline gap-2">
              <div class="text-2xl font-semibold text-highlighted tabular-nums tracking-tight">
                {{ data.advanced.surges.length }}
              </div>
              <div class="text-sm text-muted">
                {{ t('advanced_surges_matches') }}
              </div>
            </div>

            <div v-if="data.advanced.surges.length > 0" class="mt-4 text-xs font-medium text-muted">
              {{
                t('advanced_surges_mean_duration', {
                  seconds: Math.round(
                    data.advanced.surges.reduce((a: any, b: any) => a + b.duration, 0) /
                      data.advanced.surges.length
                  )
                })
              }}
            </div>
          </div>
          <div v-else class="text-muted text-xs font-medium py-4">
            {{ t('advanced_wprime_empty') }}
          </div>
        </div>

        <!-- 6. Fatigue Sensitivity (Late Fade) -->
        <div
          data-mouse-shortcut
          class="group -m-3 cursor-pointer rounded-lg p-3 transition-colors hover:bg-muted"
          @click="
            () => {
              data.advanced.fatigueSensitivity &&
                data.advanced.fatigueSensitivity.decay !== null &&
                emit('open-metric', {
                  key: 'Durability (Late Fade)',
                  label: t('advanced_fade_title'),
                  value: formatNumber(data.advanced.fatigueSensitivity.decay, 1),
                  unit: '%'
                })
            }
          "
        >
          <div class="flex items-center justify-between gap-2 mb-1">
            <h3 class="text-sm font-semibold text-highlighted">
              <button type="button" class="text-left">{{ t('advanced_fade_title') }}</button>
            </h3>
            <div class="flex items-center gap-2">
              <UPopover mode="hover">
                <button
                  type="button"
                  class="flex"
                  :aria-label="t('advanced_fade_info')"
                  @click.stop
                >
                  <UIcon name="i-ph-info-bold" class="w-4 h-4 text-dimmed cursor-help" />
                </button>
                <template #content>
                  <div class="p-3 text-sm leading-relaxed max-w-xs">
                    {{ t('advanced_fade_info') }}
                  </div>
                </template>
              </UPopover>
            </div>
          </div>

          <div v-if="data.advanced.fatigueSensitivity">
            <div class="text-2xl font-semibold text-highlighted tabular-nums tracking-tight">
              {{ formatNumber(data.advanced.fatigueSensitivity.decay, 1) }}%
            </div>
            <div class="text-xs font-medium mt-1">
              <span v-if="data.advanced.fatigueSensitivity.decay < 5" class="text-success">{{
                t('advanced_fade_elite')
              }}</span>
              <span v-else-if="data.advanced.fatigueSensitivity.decay < 10" class="text-warning">{{
                t('advanced_fade_moderate')
              }}</span>
              <span v-else class="text-error">{{ t('advanced_fade_critical') }}</span>
            </div>
          </div>
          <div v-else class="text-muted text-xs font-medium py-4">
            {{ t('advanced_fade_empty') }}
          </div>
        </div>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-6 pt-6 border-t border-default">
        <!-- 7. Stability Metrics -->
        <div>
          <div class="flex items-center justify-between gap-2 mb-1">
            <h3 class="text-sm font-semibold text-highlighted">
              {{ t('advanced_stability_title') }}
            </h3>
            <UPopover mode="hover">
              <button
                type="button"
                class="flex"
                :aria-label="t('advanced_stability_info')"
                @click.stop
              >
                <UIcon name="i-ph-info-bold" class="w-4 h-4 text-dimmed cursor-help" />
              </button>
              <template #content>
                <div class="p-3 text-sm leading-relaxed max-w-xs">
                  {{ t('advanced_stability_info') }}
                </div>
              </template>
            </UPopover>
          </div>

          <div v-if="data.advanced.powerStability || data.advanced.paceStability">
            <div class="flex items-baseline gap-8">
              <div v-if="data.advanced.powerStability">
                <div class="text-2xl font-semibold text-highlighted tabular-nums tracking-tight">
                  {{ formatNumber(data.advanced.powerStability.overallCoV, 1) }}%
                </div>
                <div class="text-xs font-medium text-muted mt-1">
                  {{ t('advanced_stability_power') }}
                </div>
              </div>
              <div v-if="data.advanced.paceStability">
                <div class="text-2xl font-semibold text-highlighted tabular-nums tracking-tight">
                  {{ formatNumber(data.advanced.paceStability.overallCoV, 1) }}%
                </div>
                <div class="text-xs font-medium text-muted mt-1">
                  {{ t('advanced_stability_pace') }}
                </div>
              </div>
            </div>

            <div class="mt-3 flex h-12 items-end gap-1.5">
              <div
                v-for="i in (
                  data.advanced.powerStability || data.advanced.paceStability
                ).intervalStability.slice(0, 10)"
                :key="i.index"
                class="flex-1 cursor-help rounded-t-sm bg-data-blue"
                :style="{ height: `${Math.min(100, Math.max(8, i.cov * 5))}%` }"
                :title="
                  t('advanced_stability_bar', { label: i.label, value: formatNumber(i.cov, 1) })
                "
              />
            </div>
            <div class="text-xs font-medium text-muted mt-2">
              {{ t('advanced_stability_spectrum') }}
            </div>
          </div>
          <div v-else class="text-muted text-xs font-medium py-4">
            {{ t('advanced_stability_empty') }}
          </div>
        </div>

        <!-- 8. Recovery Rate Trend -->
        <div v-if="data.advanced.recoveryTrend && data.advanced.recoveryTrend.length > 0">
          <div class="flex items-center justify-between gap-2 mb-1">
            <h3 class="text-sm font-semibold text-highlighted">
              {{ t('advanced_recovery_title') }}
            </h3>
            <UPopover mode="hover">
              <button
                type="button"
                class="flex"
                :aria-label="t('advanced_recovery_info')"
                @click.stop
              >
                <UIcon name="i-ph-info-bold" class="w-4 h-4 text-dimmed cursor-help" />
              </button>
              <template #content>
                <div class="p-3 text-sm leading-relaxed max-w-xs">
                  {{ t('advanced_recovery_info') }}
                </div>
              </template>
            </UPopover>
          </div>

          <div class="h-40">
            <Line
              v-if="isChartActive"
              :data="getRecoveryTrendChartData()"
              :options="getRecoveryChartOptions()"
              :height="140"
              :destroy-delay="0"
            />
          </div>
        </div>
      </div>

      <!-- Detailed Match Analysis Table -->
      <div v-if="data.advanced.surges && data.advanced.surges.length > 0" class="space-y-4">
        <div
          data-mouse-shortcut
          class="flex justify-between items-center group cursor-pointer"
          @click="
            () => {
              showMatches = !showMatches
            }
          "
        >
          <div class="flex items-center gap-2">
            <h3 class="text-sm font-semibold text-highlighted">
              <button type="button" class="text-left" :aria-expanded="showMatches">
                {{ t('advanced_ledger_title') }}
              </button>
            </h3>
            <UIcon
              :name="showMatches ? 'i-ph-caret-up-bold' : 'i-ph-caret-down-bold'"
              class="w-4 h-4 text-dimmed group-hover:text-primary transition-colors"
            />
          </div>
        </div>

        <div v-if="showMatches" class="overflow-hidden">
          <table class="min-w-full divide-y divide-default">
            <thead class="bg-muted">
              <tr>
                <th class="px-5 py-3 text-left text-xs font-medium text-muted">
                  {{ t('advanced_ledger_start') }}
                </th>
                <th class="px-5 py-3 text-left text-xs font-medium text-muted">
                  {{ t('advanced_ledger_duration') }}
                </th>
                <th class="px-5 py-3 text-left text-xs font-medium text-muted">
                  {{ t('advanced_ledger_mean_power') }}
                </th>
                <th class="px-5 py-3 text-left text-xs font-medium text-muted">
                  {{ t('advanced_ledger_max_power') }}
                </th>
                <th class="px-5 py-3 text-left text-xs font-medium text-muted">
                  {{ t('advanced_ledger_cost') }}
                </th>
              </tr>
            </thead>
            <tbody class="bg-default divide-y divide-default">
              <tr
                v-for="(surge, idx) in data.advanced.surges"
                :key="idx"
                class="hover:bg-muted transition-colors"
              >
                <td class="px-5 py-4 whitespace-nowrap text-xs font-medium text-muted tabular-nums">
                  {{ formatTime(surge.start_time) }}
                </td>
                <td
                  class="px-5 py-4 whitespace-nowrap text-xs font-semibold text-highlighted tabular-nums"
                >
                  {{ surge.duration
                  }}<span class="text-xs ml-0.5 text-dimmed font-semibold">s</span>
                </td>
                <td
                  class="px-5 py-4 whitespace-nowrap text-xs text-warning font-semibold tabular-nums"
                >
                  {{ surge.avg_power
                  }}<span class="text-xs ml-0.5 text-dimmed font-semibold">W</span>
                </td>
                <td
                  class="px-5 py-4 whitespace-nowrap text-xs text-highlighted font-semibold tabular-nums"
                >
                  {{ surge.max_power
                  }}<span class="text-xs ml-0.5 text-dimmed font-semibold">W</span>
                </td>
                <td class="px-5 py-4 whitespace-nowrap text-xs text-muted font-medium tabular-nums">
                  <template v-if="surge.cost_avg_power !== null">
                    {{ surge.cost_avg_power
                    }}<span class="text-xs ml-0.5 text-dimmed font-semibold">W</span>
                    {{ t('advanced_ledger_avg') }}
                  </template>
                  <template v-else>-</template>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { chartAlpha, chartColors } from '~/utils/chart-colors'
  import { useTranslate } from '@tolgee/vue'
  import { Line } from 'vue-chartjs'
  import {
    Chart as ChartJS,
    CategoryScale,
    LinearScale,
    PointElement,
    LineElement,
    Title,
    Tooltip,
    Legend,
    Filler
  } from 'chart.js'
  import { hasPowerStream } from '#shared/power-use'
  import { ensureChartJsAnnotationDefaults } from '~/utils/chartjs-annotation'
  import { isRideWorkoutType } from '~/utils/metrics'

  const { t } = useTranslate('workout')

  ChartJS.register(
    CategoryScale,
    LinearScale,
    PointElement,
    LineElement,
    Title,
    Tooltip,
    Legend,
    Filler
  )

  ensureChartJsAnnotationDefaults()

  const props = defineProps<{
    workoutId: string
    publicToken?: string
    activityType?: string | null
    /** The answer of the intervals endpoint, when the page already has it. */
    analysis?: Record<string, any> | null
  }>()

  const emit = defineEmits(['open-metric'])

  const loading = ref(true)
  const hasFailed = ref(false)
  const data = ref<any>(null)
  const hasPower = computed(() => hasPowerStream(data.value?.chartData?.power))
  const showMatches = ref(false)
  const isChartActive = ref(true)
  let metricsActive = true

  // Pedaling and coasting only mean something on a bike
  const isCycling = computed(() => !props.activityType || isRideWorkoutType(props.activityType))
  // Surges are counted against the FTP: without power there are not zero of them, but none known
  const canCountSurges = computed(() =>
    Boolean(
      data.value?.advanced?.surges &&
      data.value.advanced.ftpUsed &&
      data.value.chartData?.power?.length
    )
  )

  async function fetchData() {
    if (!metricsActive) return
    hasFailed.value = false
    if (props.analysis) {
      data.value = props.analysis
      loading.value = false
      return
    }
    loading.value = true
    try {
      const endpoint = props.publicToken
        ? `/api/share/workouts/${props.publicToken}/intervals`
        : `/api/workouts/${props.workoutId}/intervals`

      const result = await $fetch<any, string & {}>(endpoint)
      if (!metricsActive) return
      data.value = props.analysis ?? result
    } catch (e) {
      console.error(e)
      hasFailed.value = !props.analysis
    } finally {
      if (metricsActive) {
        loading.value = false
      }
    }
  }

  function formatDuration(seconds: number) {
    const total = Math.round(seconds)
    const mins = Math.floor(total / 60)
    const secs = total % 60
    return `${mins}m ${secs}s`
  }

  function formatTime(seconds: number) {
    const total = Math.round(seconds)
    const hours = Math.floor(total / 3600)
    const mins = Math.floor((total % 3600) / 60)
    const secs = total % 60

    if (hours > 0)
      return `${hours}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`
    return `${mins}:${secs.toString().padStart(2, '0')}`
  }

  // Chart Helpers
  function getSparklineOptions(label: string, precision: number = 0) {
    const isDark = import.meta.client && document.documentElement.classList.contains('dark')

    return {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          mode: 'index' as const,
          intersect: false,
          callbacks: {
            label: (ctx: any) => `${label}: ${formatNumber(ctx.parsed.y, precision)}`
          }
        }
      },
      scales: {
        x: { display: false },
        y: {
          display: false,
          beginAtZero: false
        }
      },
      elements: {
        point: { radius: 0, hoverRadius: 4 },
        line: { borderWidth: 2 }
      },
      layout: { padding: 0 }
    }
  }

  function getWPrimeChartData() {
    if (!data.value?.chartData?.wPrime) return { labels: [], datasets: [] }

    const values = data.value.chartData.wPrime
    // Ensure we have labels matching the data length (approx)
    // We can just use indices for sparklines as X axis is hidden
    const labels = values.map((_: any, i: number) => i)

    return {
      labels,
      datasets: [
        {
          label: t.value('advanced_wprime_balance'),
          data: values,
          borderColor: chartColors.purple, // Purple
          backgroundColor: chartAlpha('purple', 0.1),
          fill: true,
          tension: 0.1
        }
      ]
    }
  }

  function getEfChartData() {
    if (!data.value?.chartData?.ef) return { labels: [], datasets: [] }

    const values = data.value.chartData.ef
    const labels = values.map((_: any, i: number) => i)

    return {
      labels,
      datasets: [
        {
          label: t.value('advanced_ef'),
          data: values,
          borderColor: chartColors.green, // Green
          backgroundColor: chartAlpha('green', 0.1),
          fill: false,
          tension: 0.4
        }
      ]
    }
  }

  function getRecoveryTrendChartData() {
    if (!data.value?.advanced?.recoveryTrend) return { labels: [], datasets: [] }

    const trends = data.value.advanced.recoveryTrend
    const labels = trends.map((trend: any) =>
      t.value('advanced_interval_number', { number: trend.intervalIndex + 1 })
    )
    const drops = trends.map((trend: any) => trend.drop60s)

    return {
      labels,
      datasets: [
        {
          label: t.value('advanced_recovery_drop'),
          data: drops,
          borderColor: chartColors.green,
          backgroundColor: chartAlpha('green', 0.1),
          fill: true,
          tension: 0.3,
          pointRadius: 4,
          pointHoverRadius: 6
        }
      ]
    }
  }

  function getRecoveryChartOptions() {
    return {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (ctx: any) => t.value('advanced_recovery_tooltip', { value: ctx.parsed.y })
          }
        }
      },
      scales: {
        x: {
          grid: { display: false }
        },
        y: {
          beginAtZero: true,
          title: {
            display: true,
            text: t.value('advanced_recovery_axis')
          }
        }
      }
    }
  }

  watch(
    () => props.analysis,
    () => void fetchData()
  )

  onMounted(() => {
    fetchData()
  })

  onBeforeUnmount(() => {
    metricsActive = false
    isChartActive.value = false
  })
</script>
