<template>
  <UDashboardPanel id="athlete-detail">
    <template #header>
      <UDashboardNavbar>
        <template #leading>
          <UiBackButton to="/coaching/athletes" />
        </template>
        <template #right>
          <div v-if="athlete && !error" class="flex items-center gap-2">
            <UButton
              color="neutral"
              variant="ghost"
              icon="i-ph-eye-bold"
              :aria-label="actAsDetailLabel"
              :title="actAsDetailLabel"
              @click="
                () => {
                  void actAsAthlete()
                }
              "
            >
              <span class="hidden lg:inline">{{ tr('athlete_detail_act_as', 'Act As') }}</span>
            </UButton>
            <UButton
              color="neutral"
              variant="ghost"
              icon="i-ph-chat-circle-dots-bold"
              :aria-label="tr('athlete_detail_message', 'Ask AI')"
              :title="tr('athlete_detail_message', 'Ask AI')"
              @click="
                () => {
                  void messageAthlete()
                }
              "
            >
              <span class="hidden lg:inline">{{ tr('athlete_detail_message', 'Ask AI') }}</span>
            </UButton>
            <UButton
              color="error"
              variant="ghost"
              icon="i-ph-user-minus-bold"
              :aria-label="tr('athlete_detail_remove', 'Remove Athlete')"
              :title="tr('athlete_detail_remove', 'Remove Athlete')"
              :loading="removingAthlete"
              @click="
                () => {
                  void confirmRemoveAthlete()
                }
              "
            >
              <span class="hidden lg:inline">{{
                tr('athlete_detail_remove', 'Remove Athlete')
              }}</span>
            </UButton>
          </div>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div v-if="pending" class="space-y-6">
        <USkeleton class="h-32 w-full" />
        <div class="grid grid-cols-1 md:grid-cols-3 gap-6">
          <USkeleton class="h-48 w-full" />
          <USkeleton class="h-48 w-full" />
          <USkeleton class="h-48 w-full" />
        </div>
      </div>

      <!-- 403: the coaching ended or never began; 404: there is no such athlete. -->
      <UiEmptyState
        v-else-if="error"
        icon="i-ph-user-minus-bold"
        :title="
          isAthleteUnavailable
            ? t('athlete_detail_unavailable_title')
            : tr('athlete_detail_error_title', 'Error loading athlete')
        "
        :description="
          isAthleteUnavailable
            ? t('athlete_detail_unavailable_desc')
            : tr('athlete_detail_error_desc', 'Could not load athlete profile.')
        "
      >
        <UButton to="/coaching/athletes" :label="t('athlete_detail_back_to_athletes')" />
      </UiEmptyState>

      <div v-else-if="athlete" class="space-y-6 pt-2">
        <div class="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div class="flex items-center gap-5">
            <UAvatar
              :src="athlete.image || undefined"
              :alt="athlete.name || undefined"
              size="3xl"
            />
            <div class="space-y-1">
              <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
                {{ athlete.name }}
              </h1>
              <p class="text-sm text-muted">{{ athlete.email }}</p>
              <div class="flex flex-wrap items-center gap-2">
                <UBadge
                  v-if="performanceSummary"
                  :color="getFormBadgeColor(performanceSummary.formColor)"
                  variant="subtle"
                  class="font-semibold"
                >
                  {{ labelFor(FORM_STATUS_KEYS, performanceSummary.formStatus) }}
                </UBadge>
                <UBadge
                  v-if="readinessSummary?.score != null"
                  :color="getReadinessBadgeColor(readinessSummary?.score)"
                  variant="subtle"
                  class="font-semibold"
                >
                  {{
                    t('athlete_detail_readiness_badge', {
                      status: labelFor(READINESS_KEYS, readinessSummary?.status)
                    })
                  }}
                </UBadge>
                <span
                  v-if="athlete.stats.overduePlannedCount"
                  class="text-xs text-warning font-semibold"
                >
                  {{
                    t('athlete_detail_overdue_badge', {
                      count: athlete.stats.overduePlannedCount
                    })
                  }}
                </span>
              </div>
            </div>
          </div>

          <div v-if="athlete.recommendations?.length" class="text-left lg:text-right">
            <UBadge
              :color="getRecommendationColor(athlete.recommendations[0].recommendation)"
              size="lg"
              variant="subtle"
              class="font-semibold"
            >
              {{ getRecommendationLabel(athlete.recommendations[0].recommendation) }}
            </UBadge>
            <p class="text-xs text-muted mt-1 font-medium">
              {{ t('athlete_detail_current_status') }}
            </p>
          </div>
        </div>

        <UTabs
          v-model="selectedTab"
          :items="tabItems"
          class="w-full"
          :ui="{ leadingIcon: 'hidden sm:block' }"
        >
          <template #content="{ item }">
            <div v-if="item.value === 'overview'" class="space-y-6 pt-4">
              <section class="rounded-xl border border-default bg-default p-4 sm:p-5">
                <p v-if="performanceSummary" class="mb-4 text-2xl font-semibold text-highlighted">
                  {{ labelFor(FORM_DESCRIPTION_KEYS, performanceSummary.formDescription) }}
                </p>
                <dl class="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-5">
                  <div>
                    <dt class="text-sm text-muted">{{ t('athlete_detail_fitness_ctl') }}</dt>
                    <dd
                      class="text-2xl font-semibold tabular-nums"
                      :class="currentCTL == null ? 'text-muted' : 'text-highlighted'"
                    >
                      {{ formatMetricNumber(currentCTL) }}
                    </dd>
                  </div>
                  <div>
                    <dt class="text-sm text-muted">{{ t('athlete_detail_fatigue_atl') }}</dt>
                    <dd
                      class="text-2xl font-semibold tabular-nums"
                      :class="currentATL == null ? 'text-muted' : 'text-highlighted'"
                    >
                      {{ formatMetricNumber(currentATL) }}
                    </dd>
                  </div>
                  <div>
                    <dt class="text-sm text-muted">{{ t('athlete_detail_form_tsb') }}</dt>
                    <dd
                      class="text-2xl font-semibold tabular-nums"
                      :class="getTSBColor(currentTSB)"
                    >
                      {{ formatSignedMetricNumber(currentTSB) }}
                    </dd>
                  </div>
                  <div>
                    <dt class="text-sm text-muted">{{ t('athlete_detail_readiness') }}</dt>
                    <dd
                      class="text-2xl font-semibold tabular-nums"
                      :class="readinessSummary?.score == null ? 'text-muted' : 'text-highlighted'"
                    >
                      {{
                        readinessSummary?.score != null
                          ? `${Math.round(readinessSummary.score)}%`
                          : '–'
                      }}
                    </dd>
                    <dd v-if="readinessSummary?.score == null" class="text-sm text-muted">
                      {{ $t({ key: 'data_status_none', ns: 'dashboard' }) }}
                    </dd>
                    <dd v-else-if="readinessSummary.date" class="text-sm text-muted">
                      {{ labelFor(READINESS_KEYS, readinessSummary.status) }} ·
                      {{ formatLongDate(readinessSummary.date) }}
                    </dd>
                  </div>
                  <div>
                    <dt class="text-sm text-muted">{{ t('athlete_detail_compliance_7d') }}</dt>
                    <dd
                      class="text-2xl font-semibold tabular-nums"
                      :class="
                        athlete.stats.adherence7d != null
                          ? athlete.stats.adherence7d >= 80
                            ? 'text-success'
                            : 'text-warning'
                          : 'text-muted'
                      "
                    >
                      {{
                        athlete.stats.adherence7d != null ? `${athlete.stats.adherence7d}%` : '–'
                      }}
                    </dd>
                    <dd
                      v-if="!athlete.stats.plannedCount && !athlete.stats.openTodayCount"
                      class="text-sm text-muted"
                    >
                      {{ t('athlete_card_no_plan') }}
                    </dd>
                    <dd v-else-if="athlete.stats.plannedCount" class="text-sm text-muted">
                      {{
                        t('athlete_detail_sessions_completed', {
                          completed: athlete.stats.completedCount,
                          planned: athlete.stats.plannedCount
                        })
                      }}
                    </dd>
                  </div>
                </dl>
              </section>

              <div class="grid grid-cols-1 xl:grid-cols-3 gap-4">
                <UCard class="xl:col-span-2" :ui="mobileListCardUi">
                  <template #header>
                    <div class="flex items-center justify-between gap-3">
                      <div>
                        <h2 class="text-base font-semibold text-highlighted">
                          {{ t('athlete_detail_fitness_trend') }}
                        </h2>
                        <p class="text-xs text-muted">
                          {{ t('athlete_detail_fitness_trend_desc') }}
                        </p>
                      </div>
                      <UBadge
                        v-if="performanceSummary?.lastUpdated"
                        color="neutral"
                        variant="soft"
                        class="hidden shrink-0 whitespace-nowrap sm:inline-flex"
                      >
                        {{
                          t('athlete_detail_updated', {
                            date: formatLongDate(performanceSummary.lastUpdated)
                          })
                        }}
                      </UBadge>
                    </div>
                  </template>
                  <div class="h-52 w-full sm:h-72">
                    <LineChart v-if="chartData" :data="chartData" :options="chartOptions" />
                    <div v-else class="h-full flex items-center justify-center text-muted">
                      {{ t('athlete_detail_no_trend') }}
                    </div>
                  </div>
                </UCard>

                <UCard :ui="mobileListCardUi">
                  <template #header>
                    <h2 class="text-base font-semibold text-highlighted">
                      {{ t('athlete_detail_recovery_snapshot') }}
                    </h2>
                  </template>

                  <div class="space-y-4">
                    <dl class="grid grid-cols-2 gap-3">
                      <div v-for="metric in recoveryMetrics" :key="metric.label">
                        <dt class="text-xs font-medium text-muted">{{ metric.label }}</dt>
                        <dd
                          class="text-xl font-semibold"
                          :class="metric.value == null && 'text-muted'"
                        >
                          {{ metric.value ?? '–' }}
                        </dd>
                      </div>
                    </dl>

                    <div>
                      <p class="text-xs font-medium text-muted mb-1">
                        {{ t('athlete_detail_coach_take') }}
                      </p>
                      <p class="text-sm text-default">
                        {{ recoverySummaryText }}
                      </p>
                    </div>
                  </div>
                </UCard>
              </div>

              <div class="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
                <UCard :ui="mobileListCardUi">
                  <template #header>
                    <div class="flex items-center justify-between">
                      <div>
                        <h2 class="text-base font-semibold text-highlighted">
                          {{ t('athlete_detail_upcoming_training') }}
                        </h2>
                        <p class="text-xs text-muted">
                          {{ t('athlete_detail_upcoming_training_desc') }}
                        </p>
                      </div>
                      <UButton
                        color="neutral"
                        variant="ghost"
                        size="xs"
                        @click="
                          () => {
                            selectedTab = 'calendar'
                          }
                        "
                      >
                        {{ t('athlete_detail_view_schedule') }}
                      </UButton>
                    </div>
                  </template>

                  <div v-if="athlete.plannedWorkouts?.length" class="space-y-3">
                    <div
                      v-for="workout in athlete.plannedWorkouts"
                      :key="workout.id"
                      v-press
                      class="flex items-center gap-3 -mx-3 px-3 py-2.5 rounded-lg cursor-pointer hover:bg-muted transition-colors"
                      @click="
                        () => {
                          openPlannedWorkout(workout)
                        }
                      "
                    >
                      <div class="w-12 text-center shrink-0">
                        <p class="text-xs font-medium text-muted">
                          {{ formatDayShort(workout.date) }}
                        </p>
                        <p class="text-sm font-semibold">{{ formatDateDay(workout.date) }}</p>
                      </div>
                      <div class="min-w-0 flex-1">
                        <p class="text-sm font-semibold truncate">{{ workout.title }}</p>
                        <p class="text-xs text-muted">
                          {{ activityTypeLabel(workout.type) || t('preview_workout_fallback') }} •
                          {{ formatDurationMinutes(workout.durationSec) }} •
                          {{ formatTss(workout.tss) }}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div v-else class="text-sm text-muted">
                    {{ t('athlete_card_no_upcoming') }}
                  </div>
                </UCard>

                <UiFold
                  :title="t('athlete_detail_recent_work')"
                  :summary="athlete.workouts?.length ? String(athlete.workouts.length) : undefined"
                  open="desktop"
                >
                  <div v-if="athlete.workouts?.length" class="space-y-3">
                    <div
                      v-for="workout in athlete.workouts"
                      :key="workout.id"
                      v-press
                      class="flex items-center gap-3 -mx-3 px-3 py-2.5 rounded-lg cursor-pointer hover:bg-muted transition-colors"
                      @click="
                        () => {
                          void openCompletedWorkout(workout)
                        }
                      "
                    >
                      <div class="w-14 text-center shrink-0">
                        <p class="text-xs font-medium text-muted">
                          {{ formatWorkoutDayShort(workout.date) }}
                        </p>
                        <p class="text-sm font-semibold">
                          {{ formatWorkoutDateDay(workout.date) }}
                        </p>
                      </div>
                      <div class="min-w-0 flex-1">
                        <p class="text-sm font-semibold truncate">{{ workout.title }}</p>
                        <p class="text-xs text-muted">
                          {{ activityTypeLabel(workout.type) || t('preview_workout_fallback') }} •
                          {{ formatDurationMinutes(workout.durationSec) }} •
                          {{ formatStressScore(workout) || '--' }}
                        </p>
                      </div>
                      <div class="text-right shrink-0">
                        <UBadge
                          :color="
                            workout.overallScore >= 7
                              ? 'success'
                              : workout.overallScore
                                ? 'warning'
                                : 'neutral'
                          "
                          variant="subtle"
                        >
                          {{
                            workout.overallScore
                              ? `${workout.overallScore}/10`
                              : t('athlete_detail_no_score')
                          }}
                        </UBadge>
                      </div>
                    </div>
                  </div>

                  <div v-else class="text-sm text-muted">
                    {{ t('athlete_detail_no_completed_workouts') }}
                  </div>
                </UiFold>
              </div>
            </div>

            <div v-else-if="item.value === 'calendar'" class="space-y-6 pt-4">
              <div class="flex justify-end">
                <UButton
                  color="neutral"
                  variant="outline"
                  icon="i-ph-calendar-dots-bold"
                  :to="`/coaching/calendar?athlete=${athlete.id}`"
                >
                  {{ t('athlete_detail_open_calendar') }}
                </UButton>
              </div>
              <div class="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <UCard :ui="mobileListCardUi">
                  <template #header>
                    <h2 class="text-base font-semibold text-highlighted">
                      {{ t('athlete_detail_schedule_pulse') }}
                    </h2>
                  </template>
                  <div class="space-y-3">
                    <div class="flex items-center justify-between text-sm">
                      <span class="text-muted">{{ t('athlete_detail_planned_7d') }}</span>
                      <span class="font-semibold">{{ athlete.stats.plannedCount }}</span>
                    </div>
                    <div
                      v-if="athlete.stats.plannedCount"
                      class="flex items-center justify-between text-sm"
                    >
                      <span class="text-muted">{{ t('athlete_detail_completed_7d') }}</span>
                      <span class="font-semibold">{{ athlete.stats.completedCount }}</span>
                    </div>
                    <div class="flex items-center justify-between text-sm">
                      <span class="text-muted">{{ t('athlete_detail_overdue_planned') }}</span>
                      <span class="font-semibold">{{ athlete.stats.overduePlannedCount }}</span>
                    </div>
                  </div>
                </UCard>

                <UCard class="lg:col-span-2" :ui="mobileListCardUi">
                  <template #header>
                    <h2 class="text-base font-semibold text-highlighted">
                      {{ t('athlete_detail_upcoming_events') }}
                    </h2>
                  </template>
                  <div v-if="athlete.events?.length" class="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div
                      v-for="event in athlete.events"
                      :key="event.id"
                      class="rounded-lg bg-warning/5 p-4"
                    >
                      <p class="text-xs font-semibold text-warning">
                        {{
                          t('athlete_detail_days_out', {
                            count: Math.max(0, getDaysUntil(event.date))
                          })
                        }}
                      </p>
                      <p class="mt-2 font-semibold">{{ event.title }}</p>
                      <p class="text-sm text-muted mt-1">
                        {{
                          formatLocalizedDateRange(event.date, event.endDate, {
                            dateStyle: 'medium',
                            timeZone: 'UTC'
                          })
                        }}
                      </p>
                    </div>
                  </div>
                  <div v-else class="text-sm text-muted">
                    {{ t('athlete_detail_no_events') }}
                  </div>
                </UCard>
              </div>

              <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <UCard :ui="mobileListCardUi">
                  <template #header>
                    <h2 class="text-base font-semibold text-highlighted">
                      {{ t('athlete_detail_upcoming_sessions') }}
                    </h2>
                  </template>
                  <div v-if="athlete.plannedWorkouts?.length" class="space-y-3">
                    <div
                      v-for="workout in athlete.plannedWorkouts"
                      :key="workout.id"
                      v-press
                      class="-mx-3 rounded-lg px-3 py-2.5 cursor-pointer hover:bg-muted transition-colors"
                      @click="
                        () => {
                          openPlannedWorkout(workout)
                        }
                      "
                    >
                      <div class="flex items-start justify-between gap-3">
                        <div class="min-w-0">
                          <p class="font-semibold">{{ workout.title }}</p>
                          <p class="text-sm text-muted mt-1">
                            {{ formatLongDate(workout.date) }} •
                            {{ activityTypeLabel(workout.type) || t('preview_workout_fallback') }}
                          </p>
                        </div>
                        <UBadge color="neutral" variant="soft">
                          {{ formatTss(workout.tss) }}
                        </UBadge>
                      </div>
                    </div>
                  </div>
                  <div v-else class="text-sm text-muted">
                    {{ t('athlete_detail_no_planned_sessions') }}
                  </div>
                </UCard>

                <UCard :ui="mobileListCardUi">
                  <template #header>
                    <h2 class="text-base font-semibold text-highlighted">
                      {{ t('athlete_detail_recent_sessions') }}
                    </h2>
                  </template>
                  <div v-if="athlete.workouts?.length" class="space-y-3">
                    <div
                      v-for="workout in athlete.workouts"
                      :key="workout.id"
                      v-press
                      class="-mx-3 rounded-lg px-3 py-2.5 cursor-pointer hover:bg-muted transition-colors"
                      @click="
                        () => {
                          void openCompletedWorkout(workout)
                        }
                      "
                    >
                      <div class="flex items-start justify-between gap-3">
                        <div class="min-w-0">
                          <p class="font-semibold">{{ workout.title }}</p>
                          <p class="text-sm text-muted mt-1">
                            {{ formatWorkoutLongDate(workout.date) }} •
                            {{ activityTypeLabel(workout.type) || t('preview_workout_fallback') }}
                          </p>
                        </div>
                        <UBadge
                          :color="workout.plannedWorkoutId ? 'success' : 'neutral'"
                          variant="subtle"
                        >
                          {{
                            workout.plannedWorkoutId
                              ? t('athlete_detail_matched')
                              : t('athlete_detail_ad_hoc')
                          }}
                        </UBadge>
                      </div>
                    </div>
                  </div>
                  <div v-else class="text-sm text-muted">
                    {{ t('athlete_detail_no_completed_sessions') }}
                  </div>
                </UCard>
              </div>
            </div>

            <div v-else-if="item.value === 'zones'" class="space-y-6 pt-4">
              <UCard :ui="mobileListCardUi">
                <dl class="grid grid-cols-3 gap-4">
                  <div v-for="value in zoneValues" :key="value.label">
                    <dt class="text-xs font-medium text-muted">{{ value.label }}</dt>
                    <dd
                      class="text-2xl font-semibold tabular-nums"
                      :class="value.value == null ? 'text-muted' : 'text-highlighted'"
                    >
                      {{ value.value ?? '–' }}
                      <span v-if="value.value != null" class="text-sm font-normal text-muted">{{
                        value.unit
                      }}</span>
                    </dd>
                  </div>
                </dl>
              </UCard>

              <div class="grid grid-cols-1 xl:grid-cols-2 gap-6">
                <UCard :ui="mobileListCardUi">
                  <template #header>
                    <h2 class="text-base font-semibold text-highlighted">
                      {{ t('athlete_detail_power_zones') }}
                    </h2>
                  </template>
                  <div v-if="athlete.zones?.power?.length" class="divide-y divide-default">
                    <div
                      v-for="zone in athlete.zones.power"
                      :key="zone.name"
                      class="flex items-center justify-between py-3 first:pt-0 last:pb-0"
                    >
                      <span class="font-semibold">{{ zone.name }}</span>
                      <span class="text-sm text-muted">{{ zone.min }}-{{ zone.max }} W</span>
                    </div>
                  </div>
                  <div v-else class="text-sm text-muted">
                    {{ t('athlete_detail_no_power_zones') }}
                  </div>
                </UCard>

                <UCard :ui="mobileListCardUi">
                  <template #header>
                    <h2 class="text-base font-semibold text-highlighted">
                      {{ t('athlete_detail_hr_zones') }}
                    </h2>
                  </template>
                  <div v-if="athlete.zones?.hr?.length" class="divide-y divide-default">
                    <div
                      v-for="zone in athlete.zones.hr"
                      :key="zone.name"
                      class="flex items-center justify-between py-3 first:pt-0 last:pb-0"
                    >
                      <span class="font-semibold">{{ zone.name }}</span>
                      <span class="text-sm text-muted">{{ zone.min }}-{{ zone.max }} bpm</span>
                    </div>
                  </div>
                  <div v-else class="text-sm text-muted">
                    {{ t('athlete_detail_no_hr_zones') }}
                  </div>
                </UCard>
              </div>
            </div>

            <div v-else-if="item.value === 'nutrition'" class="space-y-6 pt-4">
              <CoachingAthleteNutritionSummary :athlete-id="athleteId" />
            </div>
          </template>
        </UTabs>
      </div>
    </template>
  </UDashboardPanel>

  <UModal
    v-model:open="showWorkoutPreviewModal"
    :title="t('preview_title')"
    :description="t('preview_description')"
  >
    <template #body>
      <div v-if="selectedWorkout" class="space-y-4">
        <div>
          <div class="text-lg font-semibold">{{ selectedWorkout.title }}</div>
          <div class="text-xs text-muted">
            {{ activityTypeLabel(selectedWorkout.type) || t('preview_workout_fallback') }} •
            {{ formatWorkoutLongDate(selectedWorkout.date) }}
          </div>
        </div>
        <div class="grid grid-cols-2 gap-3">
          <div>
            <div class="text-xs font-medium text-muted">
              {{ t('preview_duration') }}
            </div>
            <div class="mt-1 text-base font-semibold">
              {{ formatDurationMinutes(selectedWorkout.durationSec) }}
            </div>
          </div>
          <div>
            <div class="text-xs font-medium text-muted">
              {{ getStressScoreUnit(selectedWorkout) }}
            </div>
            <div class="mt-1 text-base font-semibold">
              {{ Math.round(getStressScore(selectedWorkout)) }}
            </div>
          </div>
        </div>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { formatStressScore, getStressScore, getStressScoreUnit } from '~~/shared/training-load'
  import { useEnumLabel } from '~/composables/useEnumLabel'

  import { chartAlpha, chartColors } from '~/utils/chart-colors'
  import { useTranslate } from '@tolgee/vue'
  import { Line as LineChart } from 'vue-chartjs'
  import { mobileListCardUi } from '~/utils/mobile-surface-ui'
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

  const { activityTypeLabel } = useEnumLabel()
  const { serverError } = useServerMessage()

  definePageMeta({
    middleware: 'auth'
  })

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

  const { tr } = useCoachingI18n()
  const { t } = useTranslate('coaching')
  const { formatDateUTC, timezone: coachTimezone, formatWeight } = useFormat()
  const { formatLocalizedDate, formatLocalizedDateRange } = useLocalizedDate()
  const route = useRoute()
  const router = useRouter()
  const coachingStore = useCoachingStore()
  const { messageAthlete: openAthleteChat } = useCoachingMessageAthlete()
  const toast = useToast()
  const athleteId = computed(() => String(route.params.id || ''))
  const removingAthlete = ref(false)

  interface AthleteProfile {
    id: string
    name: string | null
    email: string | null
    image: string | null
    timezone?: string | null
    currentFitnessScore: number | null
    profileLastUpdated: Date | string | null
    recommendations: any[]
    wellness: any[]
    plannedWorkouts: any[]
    events: any[]
    workouts: any[]
    performanceSummary: {
      currentCTL: number | null
      currentATL: number | null
      currentTSB: number | null
      formStatus: string
      formColor: string
      formDescription: string
      lastUpdated: Date | string | null
    }
    readinessSummary: {
      score: number | null
      status: string
      date: Date | string | null
      sleepScore: number | null
      hrv: number | null
      restingHr: number | null
      weight: number | null
    }
    zones: any
    zoneSummary: {
      ftp: number | null
      lthr: number | null
      maxHr: number | null
    }
    stats: {
      adherence7d: number | null
      completedCount: number
      plannedCount: number
      openTodayCount?: number
      overduePlannedCount: number
    }
  }

  // Forwards the visitor's cookies during server rendering; plain $fetch does not (401 on reload).
  const requestFetch = useRequestFetch() as any
  const {
    data: athlete,
    pending,
    error
  } = useAsyncData<AthleteProfile>(
    () => `athlete-${athleteId.value}`,
    () => requestFetch(`/api/coaching/athletes/${athleteId.value}`),
    {
      lazy: true,
      watch: [athleteId]
    }
  ) as any

  const isAthleteUnavailable = computed(() => [403, 404].includes(error.value?.statusCode))

  // Server labels with a fixed set; unknown values are shown as they arrive.
  const FORM_STATUS_KEYS: Record<string, string> = {
    'No Fitness': 'status_form_no_fitness',
    Performance: 'status_form_performance',
    Maintenance: 'status_form_maintenance',
    Productive: 'status_form_productive',
    Cautionary: 'status_form_cautionary',
    Overreaching: 'status_form_overreaching'
  }
  const FORM_DESCRIPTION_KEYS: Record<string, string> = {
    'Resting too long; fitness declining': 'status_form_no_fitness_desc',
    'Fresh and ready to race; peak form': 'status_form_performance_desc',
    'Neutral zone; maintaining fitness': 'status_form_maintenance_desc',
    'Optimal training zone; building fitness': 'status_form_productive_desc',
    'High fatigue; injury risk increasing': 'status_form_cautionary_desc',
    'Severe fatigue; rest needed immediately': 'status_form_overreaching_desc'
  }
  const READINESS_KEYS: Record<string, string> = {
    Unknown: 'status_readiness_unknown',
    High: 'status_readiness_high',
    Moderate: 'status_readiness_moderate',
    Strained: 'status_readiness_strained',
    Low: 'status_readiness_low'
  }

  function labelFor(keys: Record<string, string>, value: string | null | undefined) {
    const key = value ? keys[value] : undefined
    return key ? t.value(key) : value
  }

  const athleteName = computed(
    () => athlete.value?.name || t.value('athlete_detail_profile_fallback')
  )

  // Accessible name for the act-as trigger, mirroring AthleteCard's actAsLabel
  // (CW-642). Reuses the same `athlete_card_act_as_aria` Tolgee key and the
  // same name || email || 'Athlete' fallback so a nameless athlete never
  // yields a dangling label.
  const actAsDetailLabel = computed(() =>
    tr('athlete_card_act_as_aria', 'View the app as {name}', {
      name: (athlete.value?.name ||
        athlete.value?.email ||
        tr('team_role_athlete', 'Athlete')) as string
    })
  )

  useHead({
    title: computed(() => t.value('athlete_detail_head_title', { name: athleteName.value }))
  })

  const selectedTab = ref('overview')
  const showWorkoutPreviewModal = ref(false)
  const selectedWorkout = ref<any | null>(null)
  const tabItems = computed(() => [
    { value: 'overview', label: t.value('nav_overview'), icon: 'i-ph-squares-four-bold' },
    { value: 'calendar', label: t.value('nav_calendar'), icon: 'i-ph-calendar-blank-bold' },
    {
      value: 'zones',
      label: t.value('athlete_detail_tab_zones'),
      icon: 'i-ph-sliders-horizontal-bold'
    },
    {
      value: 'nutrition',
      label: t.value('athlete_detail_tab_nutrition'),
      icon: 'i-ph-fork-knife-bold'
    }
  ])

  const performanceSummary = computed(() => athlete.value?.performanceSummary ?? null)
  const readinessSummary = computed(() => athlete.value?.readinessSummary ?? null)

  const currentCTL = computed(() => performanceSummary.value?.currentCTL ?? null)
  const currentATL = computed(() => performanceSummary.value?.currentATL ?? null)
  const currentTSB = computed(() => performanceSummary.value?.currentTSB ?? null)

  const recoveryMetrics = computed(() => [
    { label: t.value('athlete_detail_sleep_score'), value: readinessSummary.value?.sleepScore },
    { label: 'HRV', value: readinessSummary.value?.hrv },
    { label: t.value('athlete_detail_resting_hr'), value: readinessSummary.value?.restingHr },
    {
      label: t.value('athlete_detail_weight'),
      // In the unit of whoever reads it
      value:
        readinessSummary.value?.weight == null ? null : formatWeight(readinessSummary.value.weight)
    }
  ])

  const zoneValues = computed(() => [
    { label: 'FTP', value: athlete.value?.zoneSummary?.ftp, unit: 'W' },
    { label: 'LTHR', value: athlete.value?.zoneSummary?.lthr, unit: 'bpm' },
    {
      label: t.value('athlete_detail_max_hr'),
      value: athlete.value?.zoneSummary?.maxHr,
      unit: 'bpm'
    }
  ])

  const recoverySummaryText = computed(() => {
    if (readinessSummary.value?.score == null) {
      return t.value('athlete_detail_recovery_none')
    }

    if ((readinessSummary.value.score ?? 0) >= 80) {
      return t.value('athlete_detail_recovery_strong')
    }

    if ((readinessSummary.value.score ?? 0) >= 60) {
      return t.value('athlete_detail_recovery_fair')
    }

    return t.value('athlete_detail_recovery_low')
  })

  const getTSBColor = (tsb: number | null) => {
    if (tsb === null) return 'text-muted'
    if (tsb > 5) return 'text-success'
    if (tsb < -25) return 'text-error'
    if (tsb < -10) return 'text-warning'
    return 'text-highlighted'
  }

  const getFormBadgeColor = (color: string | null | undefined) => {
    if (color === 'green') return 'success'
    if (color === 'yellow') return 'warning'
    if (color === 'orange' || color === 'red') return 'error'
    if (color === 'blue') return 'primary'
    return 'neutral'
  }

  const getReadinessBadgeColor = (score: number | null | undefined) => {
    if (score === null || score === undefined) return 'neutral'
    if (score >= 80) return 'success'
    if (score >= 60) return 'primary'
    if (score >= 40) return 'warning'
    return 'error'
  }

  const getRecommendationColor = (rec: string) => {
    const colors: Record<string, 'success' | 'warning' | 'error' | 'neutral'> = {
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

  function formatMetricNumber(value: number | null | undefined) {
    return formatNumber(value)
  }

  function formatSignedMetricNumber(value: number | null | undefined) {
    if (value === null || value === undefined) return '–'
    const rounded = Math.round(value)
    return rounded > 0 ? `+${formatNumber(rounded)}` : formatNumber(rounded)
  }

  const athleteTimezone = computed(() => athlete.value?.timezone || coachTimezone.value || 'UTC')

  function formatDayShort(date: string) {
    return formatLocalizedDate(date, { weekday: 'short', timeZone: 'UTC' })
  }

  function formatDateDay(date: string) {
    return formatDateUTC(date, 'd')
  }

  function formatLongDate(date: string | Date) {
    return formatLocalizedDate(date, {
      month: 'long',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC'
    })
  }

  function formatWorkoutDayShort(date: string) {
    return formatLocalizedDate(date, { weekday: 'short', timeZone: athleteTimezone.value })
  }

  function formatWorkoutDateDay(date: string) {
    return formatLocalizedDate(date, { day: 'numeric', timeZone: athleteTimezone.value })
  }

  function formatWorkoutLongDate(date: string | Date) {
    return formatLocalizedDate(date, {
      month: 'long',
      day: 'numeric',
      year: 'numeric',
      timeZone: athleteTimezone.value
    })
  }

  function formatDurationMinutes(durationSec: number | null | undefined) {
    if (!durationSec) return '–'
    return `${Math.round(durationSec / 60)}m`
  }

  function formatTss(tss: number | null | undefined) {
    if (tss === null || tss === undefined) return '–'
    return `${formatNumber(tss)} TSS`
  }

  function getDaysUntil(date: string) {
    const diff = new Date(date).getTime() - new Date().getTime()
    return Math.ceil(diff / (1000 * 60 * 60 * 24))
  }

  const chartData = computed(() => {
    const history = [...(athlete.value?.wellness || [])]
      .filter((entry: any) => entry.ctl !== null || entry.atl !== null)
      .reverse()

    if (history.length < 2) return null

    return {
      labels: history.map((entry: any) =>
        formatLocalizedDate(entry.date, { month: 'short', day: 'numeric', timeZone: 'UTC' })
      ),
      datasets: [
        {
          label: t.value('athlete_detail_fitness_ctl'),
          data: history.map((entry: any) => entry.ctl),
          borderColor: chartColors.blue,
          backgroundColor: chartAlpha('blue', 0.1),
          borderWidth: 3,
          pointRadius: 0,
          tension: 0.35,
          fill: true
        },
        {
          label: t.value('athlete_detail_fatigue_atl'),
          data: history.map((entry: any) => entry.atl),
          borderColor: chartColors.red,
          borderWidth: 2,
          pointRadius: 0,
          tension: 0.35,
          borderDash: [6, 4],
          fill: false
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
      legend: {
        position: 'bottom' as const,
        labels: {
          boxWidth: 12,
          padding: 20,
          font: { size: 12, weight: 600 }
        }
      },
      tooltip: {
        enabled: true,
        padding: 12,
        titleFont: { size: 12 },
        bodyFont: { size: 13, weight: 600 }
      }
    },
    scales: {
      x: {
        grid: { display: false },
        ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 6 }
      },
      y: {
        beginAtZero: false,
        ticks: { precision: 0 }
      }
    }
  }

  function messageAthlete() {
    if (!athlete.value) return
    openAthleteChat(athlete.value)
  }

  function actAsAthlete() {
    if (!athlete.value) return
    const name = athlete.value.name || athlete.value.email || tr('team_role_athlete', 'Athlete')
    coachingStore.startActingAs(athlete.value.id, name)
  }

  async function confirmRemoveAthlete() {
    if (!athlete.value) return
    const name = athlete.value.name || athlete.value.email || t.value('athlete_detail_this_athlete')
    if (!confirm(t.value('athlete_detail_confirm_remove', { name }))) {
      return
    }

    removingAthlete.value = true
    try {
      await $fetch<any, string & {}>(`/api/coaching/athletes/${athleteId.value}`, {
        method: 'DELETE'
      })
      void useUserStore().fetchUser(true)
      toast.add({ title: t.value('athlete_detail_toast_removed'), color: 'success' })
      await router.push('/coaching/athletes')
    } catch (err: any) {
      toast.add({
        title: serverError(err) || t.value('athlete_detail_toast_remove_failed'),
        color: 'error'
      })
    } finally {
      removingAthlete.value = false
    }
  }

  function openPlannedWorkout(_workout: { id: string }) {
    void router.push(`/coaching/calendar?athlete=${athleteId.value}`)
  }

  async function openCompletedWorkout(workout: { id: string }) {
    try {
      selectedWorkout.value = await $fetch<any, string & {}>(
        `/api/coaching/athletes/${athleteId.value}/workouts/${workout.id}`
      )
      showWorkoutPreviewModal.value = true
    } catch (error: any) {
      toast.add({
        title: t.value('athlete_detail_toast_workout_failed'),
        description: serverError(error) || t.value('athlete_detail_toast_workout_failed_desc'),
        color: 'error'
      })
    }
  }
</script>
