<template>
  <UDashboardPanel id="data">
    <template #header>
      <UDashboardNavbar
        :ui="{ title: 'hidden!' }"
        :title="tr('data_page_title', 'Data Management')"
      >
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <ClientOnly>
            <DashboardTriggerMonitorButton />
          </ClientOnly>
        </template>
      </UDashboardNavbar>

      <UDashboardToolbar>
        <div class="flex gap-2 overflow-x-auto">
          <UButton
            variant="ghost"
            color="neutral"
            @click="
              () => {
                void scrollToSection('summary')
              }
            "
          >
            <UIcon name="i-ph-chart-bar-bold" class="size-4" />
            {{ tr('data_nav_summary', 'Summary') }}
          </UButton>
          <UButton
            variant="ghost"
            color="neutral"
            @click="
              () => {
                void scrollToSection('fitness')
              }
            "
          >
            <UIcon name="i-ph-heartbeat-bold" class="size-4" />
            {{ tr('data_nav_fitness', 'Fitness') }}
          </UButton>
          <UButton
            variant="ghost"
            color="neutral"
            @click="
              () => {
                void scrollToSection('planned')
              }
            "
          >
            <UIcon name="i-ph-calendar-blank-bold" class="size-4" />
            {{ tr('data_nav_planned', 'Planned') }}
          </UButton>
          <UButton
            variant="ghost"
            color="neutral"
            @click="
              () => {
                void scrollToSection('events')
              }
            "
          >
            <UIcon name="i-ph-trophy-bold" class="size-4" />
            {{ tr('data_nav_events', 'Events') }}
          </UButton>
          <UButton
            variant="ghost"
            color="neutral"
            @click="
              () => {
                void scrollToSection('workouts')
              }
            "
          >
            <UIcon name="i-ph-person-simple-bike-bold" class="size-4" />
            {{ tr('data_nav_workouts', 'Workouts') }}
          </UButton>
          <UButton
            variant="ghost"
            color="neutral"
            @click="
              () => {
                void scrollToSection('nutrition')
              }
            "
          >
            <UIcon name="i-ph-fork-knife-bold" class="size-4" />
            {{ tr('data_nav_nutrition', 'Nutrition') }}
          </UButton>
          <UButton
            variant="ghost"
            color="neutral"
            @click="
              () => {
                void scrollToSection('pipeline')
              }
            "
          >
            <UIcon name="i-ph-flow-arrow-bold" class="size-4" />
            {{ tr('data_nav_pipeline', 'Pipeline') }}
          </UButton>
        </div>
      </UDashboardToolbar>
    </template>

    <template #body>
      <div class="space-y-4 pt-2 sm:space-y-6">
        <!-- Page Header -->
        <div class="flex flex-col items-start gap-3 sm:flex-row sm:justify-between">
          <div>
            <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
              {{ tr('data_page_title', 'Data Management') }}
            </h1>
            <p class="mt-1 text-sm text-muted">
              {{
                tr('data_page_description', 'View your training data from connected integrations.')
              }}
            </p>
            <UiGarminCredit />
          </div>
          <UButton
            to="/settings/apps"
            color="neutral"
            variant="outline"
            icon="i-ph-sliders-horizontal-bold"
            class="shrink-0 whitespace-nowrap"
          >
            {{ tr('data_manage_connections', 'Manage Connections') }}
          </UButton>
        </div>

        <!-- Data Summary -->
        <div id="summary" class="scroll-mt-20" />
        <div class="bg-default rounded-xl border border-default p-4 sm:p-5">
          <h2 class="text-lg font-semibold text-highlighted mb-4">
            {{ tr('data_summary_title', 'Data Summary') }}
          </h2>

          <div class="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-6">
            <div class="text-center">
              <div class="text-3xl font-semibold text-highlighted">
                {{ dataSummary.workouts }}
              </div>
              <div class="text-sm text-toned mt-1">
                {{ tr('data_summary_workouts', 'Workouts') }}
              </div>
            </div>

            <div class="text-center">
              <div class="text-3xl font-semibold text-highlighted">
                {{ dataSummary.wellness }}
              </div>
              <div class="text-sm text-toned mt-1">
                {{ tr('data_summary_wellness', 'Wellness Entries') }}
              </div>
            </div>

            <div class="text-center">
              <div class="text-3xl font-semibold text-highlighted">
                {{ dataSummary.plannedWorkouts }}
              </div>
              <div class="text-sm text-toned mt-1">
                {{ tr('data_summary_planned', 'Planned Workouts') }}
              </div>
            </div>

            <div class="text-center">
              <div class="text-3xl font-semibold text-highlighted">
                {{ dataSummary.nutrition }}
              </div>
              <div class="text-sm text-toned mt-1">
                {{ tr('data_summary_nutrition', 'Nutrition Entries') }}
              </div>
            </div>
          </div>
        </div>

        <!-- Fitness Data Table (WHOOP & Wellness) -->
        <div id="fitness" class="scroll-mt-20" />
        <div class="bg-default rounded-xl border border-default overflow-hidden">
          <div class="px-4 py-3 border-b border-default">
            <h2 class="text-lg font-semibold text-highlighted">
              {{ tr('data_fitness_title', 'Fitness & Recovery Data') }}
            </h2>
            <p class="text-sm text-toned mt-1">
              {{
                tr(
                  'data_fitness_desc',
                  'HRV, sleep, and recovery metrics from WHOOP and Intervals.icu'
                )
              }}
            </p>
          </div>

          <div v-if="loading" class="p-8 text-center text-toned">
            {{ tr('data_loading', 'Loading...') }}
          </div>

          <div v-else-if="fitnessData.length === 0" class="p-8 text-center text-toned">
            <template v-if="hasWellnessSource">
              <p>
                {{
                  tr(
                    'data_fitness_empty_connected',
                    'No fitness data yet. Your connected apps have not delivered any so far.'
                  )
                }}
              </p>
              <UButton
                class="mt-3"
                color="neutral"
                variant="outline"
                size="sm"
                :loading="integrationStore.syncingData"
                @click="() => integrationStore.syncAllData()"
              >
                {{ tr('header_sync_data', 'Sync data') }}
              </UButton>
            </template>
            <template v-else>
              {{
                tr(
                  'data_fitness_empty',
                  'No fitness data found. Connect WHOOP and sync data to get started.'
                )
              }}
            </template>
          </div>

          <div
            v-else
            class="overflow-x-auto"
            role="region"
            tabindex="0"
            :aria-label="tr('data_fitness_title', 'Fitness & Recovery Data')"
          >
            <table class="min-w-full divide-y divide-default">
              <caption class="sr-only">
                {{
                  tr('data_table_fitness_caption', 'Fitness and recovery metrics')
                }}
              </caption>
              <thead class="bg-muted">
                <tr>
                  <th scope="col" class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_date', 'Date') }}
                  </th>
                  <th scope="col" class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_recovery', 'Recovery') }}
                  </th>
                  <th scope="col" class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_hrv', 'HRV (rMSSD)') }}
                  </th>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_resting_hr', 'Resting HR') }}
                  </th>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_sleep', 'Sleep') }}
                  </th>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_sleep_score', 'Sleep Score') }}
                  </th>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_spo2', 'SpO2') }}
                  </th>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_ai_analysis', 'AI Analysis') }}
                  </th>
                </tr>
              </thead>
              <tbody class="bg-default divide-y divide-default">
                <tr v-for="data in fitnessData" :key="data.id">
                  <td class="px-4 py-3 whitespace-nowrap text-sm text-highlighted">
                    {{ formatDate(data.date) }}
                  </td>
                  <td class="px-4 py-3 whitespace-nowrap text-sm">
                    <span
                      v-if="data.recoveryScore != null"
                      :class="getRecoveryScoreClass(data.recoveryScore)"
                    >
                      {{ data.recoveryScore }}%
                    </span>
                    <span v-else class="text-muted">-</span>
                  </td>
                  <td class="px-4 py-3 whitespace-nowrap text-sm text-toned">
                    {{ data.hrv ? formatNumber(data.hrv) + ' ms' : '-' }}
                  </td>
                  <td class="px-4 py-3 whitespace-nowrap text-sm text-toned">
                    {{ data.restingHr ? data.restingHr + ' bpm' : '-' }}
                  </td>
                  <td class="px-4 py-3 whitespace-nowrap text-sm text-toned">
                    {{ data.sleepHours ? `${formatNumber(data.sleepHours, 1)} h` : '-' }}
                  </td>
                  <td class="px-4 py-3 whitespace-nowrap text-sm">
                    <span v-if="data.sleepScore" :class="getSleepScoreClass(data.sleepScore)">
                      {{ data.sleepScore }}%
                    </span>
                    <span v-else class="text-muted">-</span>
                  </td>
                  <td class="px-4 py-3 whitespace-nowrap text-sm text-toned">
                    {{ data.spO2 ? `${formatNumber(data.spO2, 1, { trimZeros: true })}%` : '-' }}
                  </td>
                  <td class="px-4 py-3 whitespace-nowrap text-sm">
                    <div class="flex items-center gap-2">
                      <span :class="getAnalysisStatusBadgeClass(data.aiAnalysisStatus)">
                        {{ getAnalysisStatusLabel(data.aiAnalysisStatus) }}
                      </span>
                      <AiFeedback
                        v-if="data.llmUsageId"
                        :llm-usage-id="data.llmUsageId"
                        :initial-feedback="data.feedback"
                        :initial-feedback-text="data.feedbackText"
                      />
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div v-if="fitnessTotalItems > 0" class="px-4 py-3 border-t border-default bg-muted">
            <div class="flex flex-col-reverse sm:flex-row items-center justify-between gap-4">
              <div class="text-xs font-medium text-muted text-center sm:text-left">
                {{
                  tr('data_showing_entries', 'Showing {from}-{to} of {total} entries', {
                    from: (fitnessPage - 1) * fitnessItemsPerPage + 1,
                    to: Math.min(fitnessPage * fitnessItemsPerPage, fitnessTotalItems),
                    total: fitnessTotalItems
                  })
                }}
              </div>
              <UPagination
                v-model:page="fitnessPage"
                :aria-label="tr('data_fitness_title', 'Fitness & Recovery Data')"
                :total="fitnessTotalItems"
                :items-per-page="fitnessItemsPerPage"
                @update:page="fetchFitnessData"
              />
            </div>
          </div>
        </div>

        <!-- Planned Workouts Section -->
        <div id="planned" class="scroll-mt-20" />
        <div class="bg-default rounded-xl border border-default overflow-hidden">
          <div class="px-4 py-3 border-b border-default">
            <h2 class="text-lg font-semibold text-highlighted">
              {{ tr('data_planned_title', 'Upcoming Planned Workouts') }}
            </h2>
          </div>

          <div v-if="loading" class="p-8 text-center text-toned">
            {{ tr('data_loading', 'Loading...') }}
          </div>

          <div v-else-if="plannedWorkouts.length === 0" class="p-8 text-center text-toned">
            {{
              tr(
                'data_planned_empty',
                'No planned workouts found. Create workouts in Intervals.icu to see them here.'
              )
            }}
          </div>

          <div
            v-else
            class="overflow-x-auto"
            role="region"
            tabindex="0"
            :aria-label="tr('data_planned_title', 'Upcoming Planned Workouts')"
          >
            <table class="min-w-full divide-y divide-default">
              <thead class="bg-muted">
                <tr>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_date', 'Date') }}
                  </th>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_workout', 'Workout') }}
                  </th>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_type', 'Type') }}
                  </th>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_duration', 'Duration') }}
                  </th>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_tss', 'TSS') }}
                  </th>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_status', 'Status') }}
                  </th>
                </tr>
              </thead>
              <tbody class="bg-default divide-y divide-default">
                <tr v-for="workout in plannedWorkouts" :key="workout.id">
                  <td class="px-4 py-3 whitespace-nowrap text-sm text-highlighted">
                    {{ formatDate(workout.date) }}
                  </td>
                  <td class="min-w-44 px-4 py-3 text-sm text-highlighted">
                    {{ workout.title }}
                  </td>
                  <td class="px-4 py-3 whitespace-nowrap text-sm text-toned">
                    {{ activityTypeLabel(workout.type) || '-' }}
                  </td>
                  <td class="px-4 py-3 whitespace-nowrap text-sm text-toned">
                    {{ workout.durationSec ? formatDuration(workout.durationSec) : '-' }}
                  </td>
                  <td class="px-4 py-3 whitespace-nowrap text-sm text-toned">
                    {{ workout.tss != null ? Math.round(workout.tss) : '-' }}
                  </td>
                  <td class="px-4 py-3 whitespace-nowrap text-sm">
                    <span
                      :class="
                        workout.completed
                          ? 'px-2 py-1 rounded text-xs font-medium bg-success/10 text-success'
                          : 'px-2 py-1 rounded text-xs font-medium bg-muted text-muted'
                      "
                    >
                      {{
                        workout.completed
                          ? tr('data_status_completed', 'Completed')
                          : workout.completionStatus === 'SKIPPED'
                            ? tr('today_skipped', 'Skipped')
                            : tr('data_status_planned', 'Planned')
                      }}
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <!-- Planned Workouts Pagination -->
          <div
            v-if="plannedWorkoutsTotalItems > 0"
            class="px-4 py-3 border-t border-default bg-muted"
          >
            <div class="flex flex-col-reverse sm:flex-row items-center justify-between gap-4">
              <div class="text-xs font-medium text-muted text-center sm:text-left">
                {{
                  tr('data_showing_entries', 'Showing {from}-{to} of {total} entries', {
                    from: (plannedWorkoutsPage - 1) * plannedWorkoutsItemsPerPage + 1,
                    to: Math.min(
                      plannedWorkoutsPage * plannedWorkoutsItemsPerPage,
                      plannedWorkoutsTotalItems
                    ),
                    total: plannedWorkoutsTotalItems
                  })
                }}
              </div>
              <UPagination
                v-model:page="plannedWorkoutsPage"
                :aria-label="tr('data_planned_title', 'Upcoming Planned Workouts')"
                :total="plannedWorkoutsTotalItems"
                :items-per-page="plannedWorkoutsItemsPerPage"
                @update:page="fetchPlannedWorkouts"
              />
            </div>
          </div>
        </div>

        <!-- Racing Events Section -->
        <div id="events" class="scroll-mt-20" />
        <div class="bg-default rounded-xl border border-default overflow-hidden">
          <div class="px-4 py-3 border-b border-default">
            <h2 class="text-lg font-semibold text-highlighted">
              {{ tr('data_events_title', 'Racing Events') }}
            </h2>
            <p class="text-sm text-toned mt-1">
              {{ tr('data_events_subtitle', 'Key races and events stored in your profile') }}
            </p>
          </div>

          <div v-if="loading" class="p-8 text-center text-toned">
            {{ tr('data_loading', 'Loading...') }}
          </div>

          <div v-else-if="events.length === 0" class="p-8 text-center text-toned">
            {{
              tr(
                'data_events_empty',
                'No events found. Add an event via the Training Plan or Goals page.'
              )
            }}
          </div>

          <div
            v-else
            class="overflow-x-auto"
            role="region"
            tabindex="0"
            :aria-label="tr('data_events_title', 'Racing Events')"
          >
            <table class="min-w-full divide-y divide-default">
              <thead class="bg-muted">
                <tr>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_date', 'Date') }}
                  </th>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_event', 'Event') }}
                  </th>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_distance', 'Distance') }}
                  </th>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_elevation', 'Elevation') }}
                  </th>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_terrain', 'Terrain') }}
                  </th>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_source', 'Source') }}
                  </th>
                </tr>
              </thead>
              <tbody class="bg-default divide-y divide-default">
                <tr v-for="event in events" :key="event.id">
                  <td class="px-4 py-3 whitespace-nowrap text-sm text-highlighted">
                    {{ formatDate(event.date) }}
                  </td>
                  <td class="min-w-44 px-4 py-3 text-sm text-highlighted">
                    <div class="font-medium">{{ event.title }}</div>
                    <div class="text-xs text-muted">
                      {{ eventTypeLabel(te, event.subType || event.type) }}
                    </div>
                  </td>
                  <td class="px-4 py-3 whitespace-nowrap text-sm text-toned tabular-nums">
                    {{ event.distance ? formatDistance(event.distance * 1000) : '-' }}
                  </td>
                  <td class="px-4 py-3 whitespace-nowrap text-sm text-toned tabular-nums">
                    {{
                      event.elevation != null
                        ? formatElevation(event.elevation, userStore.profile?.distanceUnits)
                        : '-'
                    }}
                  </td>
                  <td class="px-4 py-3 whitespace-nowrap text-sm text-toned">
                    {{ event.terrain ? terrainLabel(event.terrain) : '-' }}
                  </td>
                  <td class="px-4 py-3 whitespace-nowrap text-sm">
                    <span :class="getSourceBadgeClass(event.source || 'manual')">
                      {{ eventSourceLabel(event.source) }}
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <!-- Recent Workouts Table -->
        <div id="workouts" class="scroll-mt-20" />
        <div class="bg-default rounded-xl border border-default overflow-hidden">
          <div
            class="px-4 py-3 border-b border-default flex flex-wrap justify-between items-center gap-3"
          >
            <h2 class="text-lg font-semibold text-highlighted">
              {{ tr('data_recent_workouts', 'Recent Workouts') }}
            </h2>
            <div class="flex gap-2">
              <UButton
                to="/workouts/upload"
                icon="i-ph-upload-simple-bold"
                size="sm"
                color="primary"
                variant="solid"
                class="hidden sm:flex"
              >
                {{ tr('data_upload_fit', 'Upload FIT') }}
              </UButton>
              <UButton
                color="neutral"
                variant="outline"
                size="sm"
                class="shrink-0"
                :disabled="analyzingWorkouts"
                @click="
                  () => {
                    void analyzeAllWorkouts()
                  }
                "
              >
                <span v-if="analyzingWorkouts">{{ tr('data_analyzing', 'Analyzing...') }}</span>
                <span v-else>{{ tr('data_analyze_last', 'Analyze next 10') }}</span>
              </UButton>
            </div>
          </div>

          <div v-if="loading" class="p-8 text-center text-toned">
            {{ tr('data_loading', 'Loading...') }}
          </div>

          <div v-else-if="recentWorkouts.length === 0" class="p-8 text-center text-toned">
            {{ tr('data_workouts_empty', 'No workouts found. Sync your data to get started.') }}
          </div>

          <div
            v-else
            class="overflow-x-auto"
            role="region"
            tabindex="0"
            :aria-label="tr('data_recent_workouts', 'Recent Workouts')"
          >
            <table class="min-w-full divide-y divide-default">
              <caption class="sr-only">
                {{
                  tr('data_table_workouts_caption', 'Recent workouts')
                }}
              </caption>
              <thead class="bg-muted">
                <tr>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_date', 'Date') }}
                  </th>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_activity', 'Activity') }}
                  </th>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_type', 'Type') }}
                  </th>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_duration', 'Duration') }}
                  </th>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_load', 'Load') }}
                  </th>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_score', 'Score') }}
                  </th>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_avg_hr', 'Avg HR') }}
                  </th>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_stream_data', 'Stream Data') }}
                  </th>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_ai_analysis', 'AI Analysis') }}
                  </th>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_source', 'Source') }}
                  </th>
                </tr>
              </thead>
              <tbody class="bg-default divide-y divide-default">
                <tr
                  v-for="workout in recentWorkouts"
                  :key="workout.id"
                  data-mouse-shortcut
                  class="cursor-pointer hover:bg-muted transition-colors"
                  @click="
                    () => {
                      void navigateToWorkout(workout.id)
                    }
                  "
                >
                  <td class="px-4 py-3 whitespace-nowrap text-sm text-highlighted">
                    {{ formatDate(workout.date, timezone) }}
                  </td>
                  <td class="min-w-44 px-4 py-3 text-sm text-highlighted">
                    <button
                      type="button"
                      class="text-left hover:underline"
                      :aria-label="
                        tr('data_open_workout', 'Open workout: {title}', { title: workout.title })
                      "
                      @click.stop="navigateToWorkout(workout.id)"
                    >
                      {{ workout.title }}
                    </button>
                  </td>
                  <td class="px-4 py-3 whitespace-nowrap text-sm text-toned">
                    {{ activityTypeLabel(workout.type) }}
                  </td>
                  <td class="px-4 py-3 whitespace-nowrap text-sm text-toned">
                    {{ formatDuration(workout.durationSec) }}
                  </td>
                  <td class="px-4 py-3 whitespace-nowrap text-sm text-toned">
                    {{
                      getStressScoreUnit(workout) === 'TRIMP'
                        ? formatStressScore(workout)
                        : formatStressScore(workout)
                          ? formatNumber(getStressScore(workout))
                          : '-'
                    }}
                  </td>
                  <td class="px-4 py-3 whitespace-nowrap text-sm">
                    <span
                      v-if="workout.overallScore"
                      :class="getScoreBadgeClass(workout.overallScore)"
                    >
                      {{ workout.overallScore }}/10
                    </span>
                    <span v-else class="text-muted">-</span>
                  </td>
                  <td class="px-4 py-3 whitespace-nowrap text-sm text-toned">
                    {{ workout.averageHr ? workout.averageHr + ' bpm' : '-' }}
                  </td>
                  <td class="px-4 py-3 whitespace-nowrap text-sm">
                    <span
                      v-if="workout.streams?.id || workout.streams?.length"
                      class="text-success flex items-center gap-1"
                    >
                      <UIcon name="i-ph-check-circle-bold" class="w-4 h-4" />
                      <span>{{ tr('data_yes', 'Yes') }}</span>
                    </span>
                    <span v-else class="text-muted flex items-center gap-1">
                      <UIcon name="i-ph-x-circle-bold" class="w-4 h-4" />
                      <span>{{ tr('data_no', 'No') }}</span>
                    </span>
                  </td>
                  <td class="px-4 py-3 whitespace-nowrap text-sm">
                    <div class="flex items-center gap-2">
                      <span :class="getAnalysisStatusBadgeClass(workout.aiAnalysisStatus)">
                        {{ getAnalysisStatusLabel(workout.aiAnalysisStatus) }}
                      </span>
                      <AiFeedback
                        v-if="workout.llmUsageId"
                        :llm-usage-id="workout.llmUsageId"
                        :initial-feedback="workout.feedback"
                        :initial-feedback-text="workout.feedbackText"
                      />
                    </div>
                  </td>
                  <td class="px-4 py-3 whitespace-nowrap text-sm">
                    <span :class="getSourceBadgeClass(workout.source)">
                      {{ getWorkoutCredit(workout, tWorkout) }}
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <!-- Workouts Pagination -->
          <div v-if="workoutsTotalItems > 0" class="px-4 py-3 border-t border-default bg-muted">
            <div class="flex flex-col-reverse sm:flex-row items-center justify-between gap-4">
              <div class="text-xs font-medium text-muted text-center sm:text-left">
                {{
                  tr('data_showing_entries', 'Showing {from}-{to} of {total} entries', {
                    from: (workoutsPage - 1) * workoutsItemsPerPage + 1,
                    to: Math.min(workoutsPage * workoutsItemsPerPage, workoutsTotalItems),
                    total: workoutsTotalItems
                  })
                }}
              </div>
              <UPagination
                v-model:page="workoutsPage"
                :aria-label="tr('data_recent_workouts', 'Recent Workouts')"
                :total="workoutsTotalItems"
                :items-per-page="workoutsItemsPerPage"
                @update:page="fetchRecentWorkouts"
              />
            </div>
          </div>
        </div>

        <!-- Nutrition Data Table -->
        <div id="nutrition" class="scroll-mt-20" />
        <div class="bg-default rounded-xl border border-default overflow-hidden">
          <div class="px-4 py-3 border-b border-default">
            <div class="flex flex-wrap justify-between items-center gap-3">
              <div class="min-w-0">
                <h2 class="text-lg font-semibold text-highlighted">
                  {{ tr('data_nutrition_title', 'Nutrition Data') }}
                </h2>
                <p class="text-sm text-toned mt-1">
                  {{ tr('data_nutrition_subtitle', 'Daily calorie and macro tracking from Yazio') }}
                </p>
              </div>
              <UButton
                color="neutral"
                variant="outline"
                size="sm"
                class="shrink-0"
                :disabled="analyzingNutrition"
                @click="
                  () => {
                    void analyzeAllNutrition()
                  }
                "
              >
                <span v-if="analyzingNutrition">{{ tr('data_analyzing', 'Analyzing...') }}</span>
                <span v-else>{{ tr('data_analyze_last', 'Analyze next 10') }}</span>
              </UButton>
            </div>
          </div>

          <div v-if="loading" class="p-8 text-center text-toned">
            {{ tr('data_loading', 'Loading...') }}
          </div>

          <div v-else-if="nutritionData.length === 0" class="p-8 text-center text-toned">
            <template v-if="hasNutritionSource">
              <p>
                {{
                  tr(
                    'data_nutrition_empty_connected',
                    'No nutrition data yet. Your connected apps have not delivered any so far.'
                  )
                }}
              </p>
              <UButton
                class="mt-3"
                color="neutral"
                variant="outline"
                size="sm"
                :loading="integrationStore.syncingData"
                @click="() => integrationStore.syncAllData()"
              >
                {{ tr('header_sync_data', 'Sync data') }}
              </UButton>
            </template>
            <template v-else>
              {{
                tr(
                  'data_nutrition_empty',
                  'No nutrition data found. Connect Yazio and sync data to get started.'
                )
              }}
            </template>
          </div>

          <div
            v-else
            class="overflow-x-auto"
            role="region"
            tabindex="0"
            :aria-label="tr('data_nutrition_title', 'Nutrition Data')"
          >
            <table class="min-w-full divide-y divide-default">
              <caption class="sr-only">
                {{
                  tr('data_table_nutrition_caption', 'Nutrition entries')
                }}
              </caption>
              <thead class="bg-muted">
                <tr>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_date', 'Date') }}
                  </th>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_calories', 'Calories') }}
                  </th>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_protein', 'Protein') }}
                  </th>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_carbs', 'Carbs') }}
                  </th>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_fat', 'Fat') }}
                  </th>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_water', 'Water') }}
                  </th>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_score', 'Score') }}
                  </th>
                  <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                    {{ tr('data_col_ai_analysis', 'AI Analysis') }}
                  </th>
                </tr>
              </thead>
              <tbody class="bg-default divide-y divide-default">
                <tr
                  v-for="nutrition in nutritionData"
                  :key="nutrition.id"
                  data-mouse-shortcut
                  class="cursor-pointer hover:bg-muted transition-colors"
                  @click="
                    () => {
                      void navigateToNutrition(nutrition.id)
                    }
                  "
                >
                  <td class="px-4 py-3 whitespace-nowrap text-sm text-highlighted">
                    <button
                      type="button"
                      class="text-left hover:underline"
                      :aria-label="
                        tr('data_open_nutrition', 'Open nutrition entry for {date}', {
                          date: formatDate(nutrition.date)
                        })
                      "
                      @click.stop="navigateToNutrition(nutrition.id)"
                    >
                      {{ formatDate(nutrition.date) }}
                    </button>
                  </td>
                  <td class="px-4 py-3 whitespace-nowrap text-sm text-toned">
                    <span v-if="nutrition.calories">
                      {{ formatNumber(nutrition.calories) }}
                      <span v-if="nutrition.caloriesGoal" class="text-xs text-muted">
                        / {{ formatNumber(nutrition.caloriesGoal) }} kcal
                      </span>
                    </span>
                    <span v-else class="text-muted">-</span>
                  </td>
                  <td class="px-4 py-3 whitespace-nowrap text-sm text-toned">
                    {{ formatMacro(nutrition, 'protein') }}
                  </td>
                  <td class="px-4 py-3 whitespace-nowrap text-sm text-toned">
                    {{ formatMacro(nutrition, 'carbs') }}
                  </td>
                  <td class="px-4 py-3 whitespace-nowrap text-sm text-toned">
                    {{ formatMacro(nutrition, 'fat') }}
                  </td>
                  <td class="px-4 py-3 whitespace-nowrap text-sm text-toned">
                    {{ nutrition.waterMl ? formatNumber(nutrition.waterMl / 1000, 1) + ' L' : '-' }}
                  </td>
                  <td class="px-4 py-3 whitespace-nowrap text-sm">
                    <span
                      v-if="(nutrition as any).overallScore"
                      :class="getScoreBadgeClass((nutrition as any).overallScore)"
                    >
                      {{ (nutrition as any).overallScore }}/10
                    </span>
                    <span v-else class="text-muted">-</span>
                  </td>
                  <td class="px-4 py-3 whitespace-nowrap text-sm">
                    <div class="flex items-center gap-2">
                      <span
                        :class="getAnalysisStatusBadgeClass((nutrition as any).aiAnalysisStatus)"
                      >
                        {{ getAnalysisStatusLabel((nutrition as any).aiAnalysisStatus) }}
                      </span>
                      <AiFeedback
                        v-if="(nutrition as any).llmUsageId"
                        :llm-usage-id="(nutrition as any).llmUsageId"
                        :initial-feedback="(nutrition as any).feedback"
                        :initial-feedback-text="(nutrition as any).feedbackText"
                      />
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <!-- Nutrition Pagination -->
          <div v-if="nutritionTotalItems > 0" class="px-4 py-3 border-t border-default bg-muted">
            <div class="flex flex-col-reverse sm:flex-row items-center justify-between gap-4">
              <div class="text-xs font-medium text-muted text-center sm:text-left">
                {{
                  tr('data_showing_entries', 'Showing {from}-{to} of {total} entries', {
                    from: (nutritionPage - 1) * nutritionItemsPerPage + 1,
                    to: Math.min(nutritionPage * nutritionItemsPerPage, nutritionTotalItems),
                    total: nutritionTotalItems
                  })
                }}
              </div>
              <UPagination
                v-model:page="nutritionPage"
                :aria-label="tr('data_nutrition_title', 'Nutrition Data')"
                :total="nutritionTotalItems"
                :items-per-page="nutritionItemsPerPage"
                @update:page="fetchNutritionData"
              />
            </div>
          </div>
        </div>

        <!-- Task Dependency Graph -->
        <div id="pipeline" class="scroll-mt-20" />
        <TaskDependencyGraph />
      </div>
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
  import { knownIntake } from '~~/shared/nutrition-intake'
  import { formatStressScore, getStressScore, getStressScoreUnit } from '~~/shared/training-load'
  import { useEnumLabel } from '~/composables/useEnumLabel'

  import { getWorkoutCredit, getWorkoutSourceLabel } from '~/utils/workout-source'
  import { useTranslate, useTolgee } from '@tolgee/vue'
  import { analyzeAllIdleToast } from '~/utils/analyze-all-toast'
  import { formatCompactDuration } from '~/utils/duration'
  import { eventTypeLabel } from '~/utils/event-labels'

  const { activityTypeLabel } = useEnumLabel()

  const { errorText } = useServerMessage()
  const { timezone } = useFormat()

  const { t } = useTranslate('dashboard')
  const { t: te } = useTranslate('events')
  const { t: tWorkout } = useTranslate('workout')
  const tolgee = useTolgee()
  const tr = (key: string, fallback: string, params?: Record<string, any>) => {
    if (typeof t.value !== 'function') return fallback
    const translated = t.value(key, params)
    return translated === key ? fallback : translated
  }

  definePageMeta({
    middleware: 'auth'
  })

  useHead({
    title: () => tr('data_page_title', 'Data Management'),
    meta: [
      {
        name: 'description',
        content: () =>
          tr(
            'data_page_meta_description',
            'Manage your connected integrations, sync data, and view training summaries.'
          )
      }
    ]
  })

  const toast = useToast()
  const userStore = useUserStore()
  const integrationStore = useIntegrationStore()

  // A connected source changes what an empty table should say.
  function hasSource(providers: string[], scope: string) {
    return Boolean(
      integrationStore.integrationStatus?.integrations?.some((integration) =>
        integration.isOAuthApp
          ? integration.scopes?.includes(scope)
          : providers.includes(integration.provider)
      )
    )
  }
  const hasWellnessSource = computed(() =>
    hasSource(
      ['intervals', 'whoop', 'garmin', 'oura', 'fitbit', 'polar', 'withings', 'ultrahuman'],
      'health:write'
    )
  )
  const hasNutritionSource = computed(() => hasSource(['yazio', 'fitbit'], 'nutrition:write'))

  const loading = ref(true)

  const dataSummary = ref({
    workouts: 0,
    wellness: 0,
    dailyMetrics: 0,
    plannedWorkouts: 0,
    nutrition: 0
  })
  const recentWorkouts = ref<any[]>([])
  const plannedWorkouts = ref<any[]>([])
  const events = ref<any[]>([])
  const fitnessData = ref<any[]>([])
  const nutritionData = ref<any[]>([])

  // Pagination state
  const fitnessPage = ref(1)
  const fitnessItemsPerPage = 14
  const fitnessTotalItems = ref(0)

  const plannedWorkoutsPage = ref(1)
  const plannedWorkoutsItemsPerPage = 10
  const plannedWorkoutsTotalItems = ref(0)

  const workoutsPage = ref(1)
  const workoutsItemsPerPage = 15
  const workoutsTotalItems = ref(0)

  const nutritionPage = ref(1)
  const nutritionItemsPerPage = 14
  const nutritionTotalItems = ref(0)

  /** At most one decimal, in the interface language. */
  function formatDistance(meters: number): string {
    const miles = userStore.profile?.distanceUnits === 'Miles'
    const value = new Intl.NumberFormat(tolgee.value.getLanguage() || 'en', {
      maximumFractionDigits: 1
    }).format(meters / (miles ? 1609.344 : 1000))
    return `${value} ${miles ? 'mi' : 'km'}`
  }

  function terrainLabel(terrain: string) {
    const key = `terrain_${terrain.toLowerCase()}`
    const label = te.value(key)
    return label === key ? terrain : label
  }

  function eventSourceLabel(source?: string | null) {
    if (!source || source.toLowerCase() === 'manual') {
      return tr('recovery_context_source_manual', 'Manual')
    }
    return getWorkoutSourceLabel({ source })
  }

  /** Has a value in one of the columns of the fitness table. */
  function hasFitnessData(day: any) {
    return [
      day.hrv,
      day.restingHr,
      day.recoveryScore,
      day.sleepScore,
      day.sleepHours,
      day.spO2
    ].some((value) => value != null)
  }

  /** The page itself, or the last one when the list became shorter meanwhile. */
  function existingPage(page: number, total: number, itemsPerPage: number) {
    return Math.min(page, Math.max(1, Math.ceil(total / itemsPerPage)))
  }

  /** The page of each table that the shown rows are of. */
  const loadedPages = { fitness: 1, planned: 1, workouts: 1, nutrition: 1 }

  /** After a failed page change, goes back to the page of the shown rows and offers the other. */
  function restoreLoadedPage(
    table: keyof typeof loadedPages,
    current: Ref<number>,
    requested: number,
    load: () => unknown
  ) {
    if (current.value !== requested || loadedPages[table] === requested) return
    current.value = loadedPages[table]
    toast.add({
      id: `data-page-${table}`,
      title: tr('data_page_load_failed', 'Could not load this page'),
      color: 'error',
      icon: 'i-ph-warning-circle-bold',
      actions: [
        {
          label: tr('notifications_retry', 'Retry'),
          onClick: () => {
            current.value = requested
            void load()
          }
        }
      ]
    })
  }

  // GET /api/wellness refuses more than 3660 days.
  const MAX_WELLNESS_RANGE_MS = 3650 * 24 * 60 * 60 * 1000

  // The summary and the fitness table share one request for the whole history, in the reduced form:
  // years of complete days are megabytes.
  let wellnessRequest: Promise<any> | null = null
  function fetchAllWellness() {
    wellnessRequest ??= $fetch<any, string & {}>('/api/wellness', {
      query: { allTime: true, compact: true }
    })
      // Without an id: a weight that was moved to a day without a record
      .then((days: any[]) => days.filter((day) => day.id && hasFitnessData(day)))
      .catch((error: unknown) => {
        wellnessRequest = null
        throw error
      })
    return wellnessRequest
  }

  // Fetch data summary
  async function fetchDataSummary() {
    try {
      const [workouts, wellness, planned, nutrition] = await Promise.all([
        $fetch<any, string & {}>('/api/workouts/count').catch((e: unknown) => {
          console.error('Workouts error:', e)
          return { count: 0 }
        }),
        fetchAllWellness().catch((e: unknown) => {
          console.error('Wellness error:', e)
          return []
        }),
        $fetch<any, string & {}>('/api/planned-workouts').catch((e: unknown) => {
          console.error('Planned workouts error:', e)
          return []
        }),
        $fetch<any, string & {}>('/api/nutrition', {
          query: { limit: 1, includeTotal: true }
        }).catch((e: unknown) => {
          console.error('Nutrition error:', e)
          return { total: 0, nutrition: [] }
        })
      ])

      dataSummary.value.workouts = workouts?.count || 0
      dataSummary.value.wellness = Array.isArray(wellness) ? wellness.length : 0
      dataSummary.value.plannedWorkouts = Array.isArray(planned) ? planned.length : 0
      dataSummary.value.nutrition = (nutrition as any)?.total || 0
    } catch (error) {
      console.error('Error fetching data summary:', error)
    }
  }

  // Fetch recent workouts
  async function fetchRecentWorkouts() {
    loading.value = true
    let page = workoutsPage.value
    try {
      // Fetch total count
      const { count } = await $fetch<any, string & {}>('/api/workouts/count')
      workoutsTotalItems.value = count
      page = existingPage(workoutsPage.value, count, workoutsItemsPerPage)
      workoutsPage.value = page

      // Fetch current page
      const offset = (page - 1) * workoutsItemsPerPage
      const workouts = await $fetch<any, string & {}>('/api/workouts', {
        query: {
          limit: workoutsItemsPerPage,
          offset
        }
      })
      // Another page was chosen meanwhile
      if (page !== workoutsPage.value) return
      recentWorkouts.value = workouts
      loadedPages.workouts = page
    } catch (error) {
      console.error('Error fetching workouts:', error)
      restoreLoadedPage('workouts', workoutsPage, page, fetchRecentWorkouts)
    } finally {
      loading.value = false
    }
  }

  // Fetch planned workouts
  async function fetchPlannedWorkouts() {
    const page = plannedWorkoutsPage.value
    try {
      const planned = await $fetch<any, string & {}>('/api/planned-workouts')
      plannedWorkoutsTotalItems.value = planned.length
      plannedWorkoutsPage.value = existingPage(
        plannedWorkoutsPage.value,
        planned.length,
        plannedWorkoutsItemsPerPage
      )
      const start = (plannedWorkoutsPage.value - 1) * plannedWorkoutsItemsPerPage
      const end = start + plannedWorkoutsItemsPerPage
      plannedWorkouts.value = planned.slice(start, end)
      loadedPages.planned = plannedWorkoutsPage.value
    } catch (error) {
      console.error('Error fetching planned workouts:', error)
      restoreLoadedPage('planned', plannedWorkoutsPage, page, fetchPlannedWorkouts)
    }
  }

  // Fetch racing events
  async function fetchEvents() {
    try {
      events.value = await ($fetch as any)('/api/events')
    } catch (error) {
      console.error('Error fetching events:', error)
    }
  }

  /** The complete days of the shown ones, newest first, in ranges that the API accepts. */
  async function fetchCompleteWellness(shown: any[]) {
    const ranges: Array<{ startDate: string; endDate: string }> = []
    for (const { date } of shown) {
      const range = ranges.at(-1)
      if (range && Date.parse(range.endDate) - Date.parse(date) <= MAX_WELLNESS_RANGE_MS) {
        range.startDate = date
      } else {
        ranges.push({ startDate: date, endDate: date })
      }
    }
    const days = await Promise.all(
      ranges.map((query) => $fetch<any, string & {}>('/api/wellness', { query }))
    )
    return days.flat()
  }

  // Fetch fitness data
  async function fetchFitnessData() {
    const page = fitnessPage.value
    try {
      const wellness = await fetchAllWellness()

      // Sort by date descending
      const sorted = [...wellness].sort(
        (a: any, b: any) => new Date(b.date).getTime() - new Date(a.date).getTime()
      )

      fitnessTotalItems.value = sorted.length
      const start = (page - 1) * fitnessItemsPerPage
      const shown = sorted.slice(start, start + fitnessItemsPerPage)
      const complete = await fetchCompleteWellness(shown)
      // Another page was chosen meanwhile
      if (page !== fitnessPage.value) return
      const completeById = new Map(complete.map((day: any) => [day.id, day]))
      fitnessData.value = shown.map((day: any) => completeById.get(day.id) ?? day)
      loadedPages.fitness = page
    } catch (error) {
      console.error('Error fetching fitness data:', error)
      restoreLoadedPage('fitness', fitnessPage, page, fetchFitnessData)
    }
  }

  // Fetch nutrition data
  async function fetchNutritionData() {
    const page = nutritionPage.value
    try {
      const response: any = await $fetch<any, string & {}>('/api/nutrition', {
        query: {
          limit: nutritionItemsPerPage,
          offset: (page - 1) * nutritionItemsPerPage,
          includeTotal: true
        }
      })
      if (page !== nutritionPage.value) return
      nutritionTotalItems.value = response.total || 0
      const lastPage = existingPage(page, nutritionTotalItems.value, nutritionItemsPerPage)
      if (lastPage < page) {
        nutritionPage.value = lastPage
        return fetchNutritionData()
      }
      nutritionData.value = response.nutrition || []
      loadedPages.nutrition = page
    } catch (error) {
      console.error('Error fetching nutrition data:', error)
      restoreLoadedPage('nutrition', nutritionPage, page, fetchNutritionData)
    }
  }

  // Utility functions
  /** Days are stored as UTC midnight; a completed workout is a moment and needs the athlete's zone. */
  function formatDate(date: string | Date, timeZone = 'UTC') {
    const locale = tolgee.value.getLanguage() || 'en'
    return new Date(date).toLocaleDateString(locale, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      timeZone
    })
  }

  function formatMacro(day: any, field: 'protein' | 'carbs' | 'fat') {
    const value = knownIntake(day, field)
    return value === null ? '-' : `${formatNumber(value)} g`
  }

  function formatDuration(seconds: number) {
    if (seconds > 0 && seconds < 60) return formatCompactDuration(seconds)
    const hours = Math.floor(seconds / 3600)
    const minutes = Math.floor((seconds % 3600) / 60)
    if (hours > 0) {
      return `${hours}h ${minutes}m`
    }
    return `${minutes}m`
  }

  function getSourceBadgeClass(source: string) {
    const baseClass = 'px-2 py-1 rounded text-xs font-medium'
    if (source === 'intervals') return `${baseClass} bg-data-blue/10 text-data-blue`
    if (source === 'whoop') return `${baseClass} bg-data-purple/10 text-data-purple`
    if (source === 'strava') return `${baseClass} bg-data-orange/10 text-data-orange`
    if (source === 'garmin') return `${baseClass} bg-data-cyan/10 text-data-cyan`
    return `${baseClass} bg-muted text-muted`
  }

  function getAnalysisStatusBadgeClass(status: string | null | undefined) {
    const baseClass = 'px-2 py-1 rounded text-xs font-medium'
    if (status === 'COMPLETED') return `${baseClass} bg-success/10 text-success`
    if (status === 'PROCESSING') return `${baseClass} bg-info/10 text-info`
    if (status === 'PENDING') return `${baseClass} bg-warning/10 text-warning`
    if (status === 'FAILED') return `${baseClass} bg-error/10 text-error`
    if (status === 'SKIPPED_EMPTY') return `${baseClass} bg-muted text-muted`
    if (status === 'OUTDATED') return `${baseClass} bg-warning/10 text-warning`
    return `${baseClass} bg-muted text-muted`
  }

  function getAnalysisStatusLabel(status: string | null | undefined) {
    if (status === 'COMPLETED') return `✓ ${tr('data_analysis_complete', 'Complete')}`
    if (status === 'PROCESSING') return `⟳ ${tr('data_analysis_processing', 'Processing')}`
    if (status === 'PENDING') return `⋯ ${tr('data_analysis_pending', 'Pending')}`
    if (status === 'FAILED') return `✗ ${tr('data_analysis_failed', 'Failed')}`
    if (status === 'SKIPPED_EMPTY') return `− ${tr('data_analysis_empty', 'Empty')}`
    if (status === 'OUTDATED') return `− ${tr('data_analysis_outdated', 'Outdated')}`
    return `− ${tr('data_analysis_not_started', 'Not Started')}`
  }

  // Navigate to workout detail page
  function navigateToWorkout(id: string) {
    navigateTo(`/workouts/${id}`)
  }

  // Navigate to nutrition detail page
  function navigateToNutrition(id: string) {
    navigateTo(`/nutrition/${id}`)
  }

  function getRecoveryScoreClass(score: number) {
    const baseClass = 'px-2 py-1 rounded text-xs font-semibold'
    if (score >= 67) return `${baseClass} bg-success/10 text-success`
    if (score >= 34) return `${baseClass} bg-warning/10 text-warning`
    return `${baseClass} bg-error/10 text-error`
  }

  function getSleepScoreClass(score: number) {
    const baseClass = 'px-2 py-1 rounded text-xs font-semibold'
    if (score >= 75) return `${baseClass} bg-success/10 text-success`
    if (score >= 50) return `${baseClass} bg-warning/10 text-warning`
    return `${baseClass} bg-error/10 text-error`
  }

  function getScoreBadgeClass(score: number) {
    const baseClass = 'px-2 py-1 rounded text-xs font-semibold'
    if (score >= 8) return `${baseClass} bg-success/10 text-success`
    if (score >= 6) return `${baseClass} bg-info/10 text-info`
    if (score >= 4) return `${baseClass} bg-warning/10 text-warning`
    return `${baseClass} bg-error/10 text-error`
  }

  function announceAnalyses({
    failure,
    skipped
  }: {
    failure?: { error?: any }
    skipped?: boolean
  }) {
    if (skipped) {
      toast.add({
        title: tWorkout.value('analyze_all_nothing_new'),
        color: 'info',
        icon: 'i-ph-info-bold'
      })
    }
    if (!failure) return
    toast.add({
      title: tr('data_analysis_failed_title', 'Analysis Failed'),
      description: failure.error?.message,
      color: 'error',
      icon: 'i-ph-warning-circle-bold'
    })
  }

  const { isRunning: analyzingWorkouts, start: startWorkoutsAnalyses } = useAnalysisBatch(
    'analyze-workout',
    { refresh: fetchRecentWorkouts, announce: announceAnalyses }
  )
  const { isRunning: analyzingNutrition, start: startNutritionAnalyses } = useAnalysisBatch(
    'analyze-nutrition',
    { refresh: fetchNutritionData, announce: announceAnalyses }
  )

  // Analyze all workouts
  async function analyzeAllWorkouts() {
    try {
      const response = await startWorkoutsAnalyses(() =>
        $fetch<any, string & {}>('/api/workouts/analyze-all', { method: 'POST' })
      )
      if (!response.triggered) {
        const { key, color, icon } = analyzeAllIdleToast(response)
        toast.add({ title: tWorkout.value(key), color, icon })
        return
      }

      toast.add({
        title: tr('data_analysis_started', 'Analysis Started'),
        description: response.message,
        color: 'success',
        icon: 'i-ph-check-circle-bold'
      })

      await fetchRecentWorkouts()
    } catch (error: any) {
      toast.add({
        title: tr('data_analysis_failed_title', 'Analysis Failed'),
        description:
          errorText(error) || tr('data_analysis_start_failed', 'Failed to start analysis'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
    }
  }

  // Analyze all nutrition records
  async function analyzeAllNutrition() {
    try {
      const response = await startNutritionAnalyses(() =>
        $fetch<any, string & {}>('/api/nutrition/analyze-all', { method: 'POST' })
      )
      if (!response.triggered) {
        const { key, color, icon } = analyzeAllIdleToast(response)
        toast.add({ title: tWorkout.value(key), color, icon })
        return
      }

      toast.add({
        title: tr('data_analysis_started', 'Analysis Started'),
        description: response.message,
        color: 'success',
        icon: 'i-ph-check-circle-bold'
      })

      await fetchNutritionData()
    } catch (error: any) {
      toast.add({
        title: tr('data_analysis_failed_title', 'Analysis Failed'),
        description:
          errorText(error) || tr('data_analysis_start_failed', 'Failed to start analysis'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
    }
  }

  // Fetch recent nutrition data
  function changeFitnessPage(page: number) {
    fitnessPage.value = page
    fetchFitnessData()
  }

  function changePlannedWorkoutsPage(page: number) {
    plannedWorkoutsPage.value = page
    fetchPlannedWorkouts()
  }

  function changeWorkoutsPage(page: number) {
    workoutsPage.value = page
    fetchRecentWorkouts()
  }

  function changeNutritionPage(page: number) {
    nutritionPage.value = page
    fetchNutritionData()
  }

  // Scroll to section
  function scrollToSection(sectionId: string) {
    const element = document.getElementById(sectionId)
    if (element) {
      element.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }

  const { onTaskCompleted } = useUserRunsState()
  onTaskCompleted('ingest-all', async () => {
    wellnessRequest = null
    await Promise.all([
      fetchDataSummary(),
      fetchRecentWorkouts(),
      fetchFitnessData(),
      fetchPlannedWorkouts(),
      fetchEvents(),
      fetchNutritionData()
    ])
  })

  // Load data on mount
  onMounted(async () => {
    void integrationStore.fetchStatus()
    await fetchDataSummary()
    await fetchRecentWorkouts()
    await fetchFitnessData()
    await fetchPlannedWorkouts()
    await fetchEvents()
    await fetchNutritionData()
  })
</script>

<style scoped>
  /* Wide tables scroll sideways: the first column stays, so every row keeps its date. */
  table :is(th, td):first-child {
    position: sticky;
    left: 0;
    z-index: 1;
    border-right: 1px solid var(--ui-border);
    background: var(--ui-bg);
  }

  table th:first-child,
  table tr[data-mouse-shortcut]:hover td:first-child {
    background: var(--ui-bg-muted);
  }
</style>
