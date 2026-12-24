<template>
  <UDashboardPanel id="data">
    <template #header>
      <UDashboardNavbar :title="tr('data_page_title', 'Data Management')">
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
            <UIcon name="i-lucide-bar-chart-3" class="w-4 h-4 mr-2" />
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
            <UIcon name="i-lucide-heart-pulse" class="w-4 h-4 mr-2" />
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
            <UIcon name="i-lucide-calendar" class="w-4 h-4 mr-2" />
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
            <UIcon name="i-lucide-trophy" class="w-4 h-4 mr-2" />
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
            <UIcon name="i-lucide-bike" class="w-4 h-4 mr-2" />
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
            <UIcon name="i-lucide-utensils" class="w-4 h-4 mr-2" />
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
            <UIcon name="i-lucide-workflow" class="w-4 h-4 mr-2" />
            {{ tr('data_nav_pipeline', 'Pipeline') }}
          </UButton>
        </div>
      </UDashboardToolbar>
    </template>

    <template #body>
      <div class="p-0 sm:p-6 space-y-4 sm:space-y-6">
        <!-- Page Header -->
        <div class="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-0">
          <div>
            <h1 class="text-2xl font-bold text-gray-900 dark:text-white">
              {{ tr('data_page_title', 'Data Management') }}
            </h1>
            <p class="text-sm text-muted mt-1">
              {{
                tr('data_page_description', 'View your training data from connected integrations.')
              }}
            </p>
          </div>
          <UButton
            to="/settings/apps"
            color="primary"
            variant="solid"
            icon="i-lucide-settings-2"
            class="shrink-0 whitespace-nowrap"
          >
            {{ tr('data_manage_connections', 'Manage Connections') }}
          </UButton>
        </div>

        <!-- Data Summary -->
        <div id="summary" class="scroll-mt-20" />
        <div
          class="bg-white dark:bg-gray-800 rounded-none sm:rounded-lg shadow-none sm:shadow ring-0 sm:ring-1 ring-gray-200 dark:ring-gray-800 border-y sm:border border-gray-200 dark:border-gray-800 p-4 sm:p-6"
        >
          <h2 class="text-xl font-semibold text-gray-900 dark:text-white mb-4">
            {{ tr('data_summary_title', 'Data Summary') }}
          </h2>

          <div class="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-6">
            <div class="text-center p-4 bg-gray-50 dark:bg-gray-900/50 rounded-lg">
              <div class="text-3xl font-bold text-blue-600 dark:text-blue-400">
                {{ dataSummary.workouts }}
              </div>
              <div class="text-sm text-gray-600 dark:text-gray-400 mt-1">
                {{ tr('data_summary_workouts', 'Workouts') }}
              </div>
            </div>

            <div class="text-center p-4 bg-gray-50 dark:bg-gray-900/50 rounded-lg">
              <div class="text-3xl font-bold text-green-600 dark:text-green-400">
                {{ dataSummary.wellness }}
              </div>
              <div class="text-sm text-gray-600 dark:text-gray-400 mt-1">
                {{ tr('data_summary_wellness', 'Wellness Entries') }}
              </div>
            </div>

            <div class="text-center p-4 bg-gray-50 dark:bg-gray-900/50 rounded-lg">
              <div class="text-3xl font-bold text-purple-600 dark:text-purple-400">
                {{ dataSummary.plannedWorkouts }}
              </div>
              <div class="text-sm text-gray-600 dark:text-gray-400 mt-1">
                {{ tr('data_summary_planned', 'Planned Workouts') }}
              </div>
            </div>

            <div class="text-center p-4 bg-gray-50 dark:bg-gray-900/50 rounded-lg">
              <div class="text-3xl font-bold text-orange-600 dark:text-orange-400">
                {{ dataSummary.nutrition }}
              </div>
              <div class="text-sm text-gray-600 dark:text-gray-400 mt-1">
                {{ tr('data_summary_nutrition', 'Nutrition Entries') }}
              </div>
            </div>
          </div>
        </div>

        <!-- Fitness Data Table (WHOOP & Wellness) -->
        <div id="fitness" class="scroll-mt-20" />
        <div
          class="bg-white dark:bg-gray-800 rounded-none sm:rounded-lg shadow-none sm:shadow ring-0 sm:ring-1 ring-gray-200 dark:ring-gray-800 border-y sm:border border-gray-200 dark:border-gray-800 overflow-hidden"
        >
          <div class="px-6 py-4 border-b border-gray-200 dark:border-gray-700">
            <h2 class="text-xl font-semibold text-gray-900 dark:text-white">
              {{ tr('data_fitness_title', 'Fitness & Recovery Data') }}
            </h2>
            <p class="text-sm text-gray-600 dark:text-gray-400 mt-1">
              {{
                tr(
                  'data_fitness_desc',
                  'HRV, sleep, and recovery metrics from WHOOP and Intervals.icu'
                )
              }}
            </p>
          </div>

          <div v-if="loading" class="p-8 text-center text-gray-600 dark:text-gray-400">
            {{ tr('data_loading', 'Loading...') }}
          </div>

          <div
            v-else-if="fitnessData.length === 0"
            class="p-8 text-center text-gray-600 dark:text-gray-400"
          >
            {{
              tr(
                'data_fitness_empty',
                'No fitness data found. Connect WHOOP and sync data to get started.'
              )
            }}
          </div>

          <div v-else class="overflow-x-auto">
            <table class="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
              <caption class="sr-only">
                {{
                  tr('data_table_fitness_caption', 'Fitness and recovery metrics')
                }}
              </caption>
              <thead class="bg-gray-50 dark:bg-gray-900">
                <tr>
                  <th
                    scope="col"
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_date', 'Date') }}
                  </th>
                  <th
                    scope="col"
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_recovery', 'Recovery') }}
                  </th>
                  <th
                    scope="col"
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_hrv', 'HRV (rMSSD)') }}
                  </th>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_resting_hr', 'Resting HR') }}
                  </th>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_sleep', 'Sleep') }}
                  </th>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_sleep_score', 'Sleep Score') }}
                  </th>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_spo2', 'SpO2') }}
                  </th>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_ai_analysis', 'AI Analysis') }}
                  </th>
                </tr>
              </thead>
              <tbody
                class="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700"
              >
                <tr v-for="data in fitnessData" :key="data.id">
                  <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-900 dark:text-white">
                    {{ formatDate(data.date) }}
                  </td>
                  <td class="px-6 py-4 whitespace-nowrap text-sm">
                    <span
                      v-if="data.recoveryScore"
                      :class="getRecoveryScoreClass(data.recoveryScore)"
                    >
                      {{ data.recoveryScore }}%
                    </span>
                    <span v-else class="text-gray-400">-</span>
                  </td>
                  <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-600 dark:text-gray-400">
                    {{ data.hrv ? Math.round(data.hrv) + ' ms' : '-' }}
                  </td>
                  <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-600 dark:text-gray-400">
                    {{ data.restingHr ? data.restingHr + ' bpm' : '-' }}
                  </td>
                  <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-600 dark:text-gray-400">
                    {{ data.sleepHours ? data.sleepHours + ' hrs' : '-' }}
                  </td>
                  <td class="px-6 py-4 whitespace-nowrap text-sm">
                    <span v-if="data.sleepScore" :class="getSleepScoreClass(data.sleepScore)">
                      {{ data.sleepScore }}%
                    </span>
                    <span v-else class="text-gray-400">-</span>
                  </td>
                  <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-600 dark:text-gray-400">
                    {{ data.spO2 ? data.spO2 + '%' : '-' }}
                  </td>
                  <td class="px-6 py-4 whitespace-nowrap text-sm">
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

          <div
            v-if="fitnessTotalItems > 0"
            class="px-6 py-4 border-t border-gray-100 dark:border-gray-800 bg-gray-50/30 dark:bg-gray-950/30"
          >
            <div class="flex flex-col-reverse sm:flex-row items-center justify-between gap-4">
              <div
                class="text-[10px] font-black uppercase tracking-widest text-gray-400 text-center sm:text-left"
              >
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
                :total="fitnessTotalItems"
                :items-per-page="fitnessItemsPerPage"
                @update:page="fetchFitnessData"
              />
            </div>
          </div>
        </div>

        <!-- Planned Workouts Section -->
        <div id="planned" class="scroll-mt-20" />
        <div
          class="bg-white dark:bg-gray-800 rounded-none sm:rounded-lg shadow-none sm:shadow ring-0 sm:ring-1 ring-gray-200 dark:ring-gray-800 border-y sm:border border-gray-200 dark:border-gray-800 overflow-hidden"
        >
          <div class="px-6 py-4 border-b border-gray-200 dark:border-gray-700">
            <h2 class="text-xl font-semibold text-gray-900 dark:text-white">
              {{ tr('data_planned_title', 'Upcoming Planned Workouts') }}
            </h2>
          </div>

          <div v-if="loading" class="p-8 text-center text-gray-600 dark:text-gray-400">
            {{ tr('data_loading', 'Loading...') }}
          </div>

          <div
            v-else-if="plannedWorkouts.length === 0"
            class="p-8 text-center text-gray-600 dark:text-gray-400"
          >
            {{
              tr(
                'data_planned_empty',
                'No planned workouts found. Create workouts in Intervals.icu to see them here.'
              )
            }}
          </div>

          <div v-else class="overflow-x-auto">
            <table class="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
              <thead class="bg-gray-50 dark:bg-gray-900">
                <tr>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_date', 'Date') }}
                  </th>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_workout', 'Workout') }}
                  </th>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_type', 'Type') }}
                  </th>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_duration', 'Duration') }}
                  </th>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_tss', 'TSS') }}
                  </th>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_status', 'Status') }}
                  </th>
                </tr>
              </thead>
              <tbody
                class="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700"
              >
                <tr v-for="workout in plannedWorkouts" :key="workout.id">
                  <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-900 dark:text-white">
                    {{ formatDate(workout.date) }}
                  </td>
                  <td class="px-6 py-4 text-sm text-gray-900 dark:text-white">
                    {{ workout.title }}
                  </td>
                  <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-600 dark:text-gray-400">
                    {{ workout.type || '-' }}
                  </td>
                  <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-600 dark:text-gray-400">
                    {{ workout.durationSec ? formatDuration(workout.durationSec) : '-' }}
                  </td>
                  <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-600 dark:text-gray-400">
                    {{ workout.tss ? Math.round(workout.tss) : '-' }}
                  </td>
                  <td class="px-6 py-4 whitespace-nowrap text-sm">
                    <span
                      :class="
                        workout.completed
                          ? 'px-2 py-1 rounded text-xs font-medium bg-green-100 text-green-800'
                          : 'px-2 py-1 rounded text-xs font-medium bg-yellow-100 text-yellow-800'
                      "
                    >
                      {{
                        workout.completed
                          ? tr('data_status_completed', 'Completed')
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
            class="px-6 py-4 border-t border-gray-100 dark:border-gray-800 bg-gray-50/30 dark:bg-gray-950/30"
          >
            <div class="flex flex-col-reverse sm:flex-row items-center justify-between gap-4">
              <div
                class="text-[10px] font-black uppercase tracking-widest text-gray-400 text-center sm:text-left"
              >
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
                :total="plannedWorkoutsTotalItems"
                :items-per-page="plannedWorkoutsItemsPerPage"
                @update:page="fetchPlannedWorkouts"
              />
            </div>
          </div>
        </div>

        <!-- Racing Events Section -->
        <div id="events" class="scroll-mt-20" />
        <div
          class="bg-white dark:bg-gray-800 rounded-none sm:rounded-lg shadow-none sm:shadow ring-0 sm:ring-1 ring-gray-200 dark:ring-gray-800 border-y sm:border border-gray-200 dark:border-gray-800 overflow-hidden"
        >
          <div class="px-6 py-4 border-b border-gray-200 dark:border-gray-700">
            <h2 class="text-xl font-semibold text-gray-900 dark:text-white">
              {{ tr('data_events_title', 'Racing Events') }}
            </h2>
            <p class="text-sm text-gray-600 dark:text-gray-400 mt-1">
              {{ tr('data_events_subtitle', 'Key races and events stored in your profile') }}
            </p>
          </div>

          <div v-if="loading" class="p-8 text-center text-gray-600 dark:text-gray-400">
            {{ tr('data_loading', 'Loading...') }}
          </div>

          <div
            v-else-if="events.length === 0"
            class="p-8 text-center text-gray-600 dark:text-gray-400"
          >
            {{
              tr(
                'data_events_empty',
                'No events found. Add an event via the Training Plan or Goals page.'
              )
            }}
          </div>

          <div v-else class="overflow-x-auto">
            <table class="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
              <thead class="bg-gray-50 dark:bg-gray-900">
                <tr>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_date', 'Date') }}
                  </th>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_event', 'Event') }}
                  </th>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_distance', 'Distance') }}
                  </th>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_elevation', 'Elevation') }}
                  </th>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_terrain', 'Terrain') }}
                  </th>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_source', 'Source') }}
                  </th>
                </tr>
              </thead>
              <tbody
                class="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700"
              >
                <tr v-for="event in events" :key="event.id">
                  <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-900 dark:text-white">
                    {{ formatDate(event.date) }}
                  </td>
                  <td class="px-6 py-4 text-sm text-gray-900 dark:text-white">
                    <div class="font-medium">{{ event.title }}</div>
                    <div class="text-xs text-gray-500">{{ event.subType || event.type }}</div>
                  </td>
                  <td
                    class="px-6 py-4 whitespace-nowrap text-sm text-gray-600 dark:text-gray-400 tabular-nums"
                  >
                    {{ event.distance ? formatDistance(event.distance * 1000) : '-' }}
                  </td>
                  <td
                    class="px-6 py-4 whitespace-nowrap text-sm text-gray-600 dark:text-gray-400 tabular-nums"
                  >
                    {{ event.elevation ? event.elevation + ' m' : '-' }}
                  </td>
                  <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-600 dark:text-gray-400">
                    {{ event.terrain || '-' }}
                  </td>
                  <td class="px-6 py-4 whitespace-nowrap text-sm">
                    <span :class="getSourceBadgeClass(event.source || 'manual')">
                      {{ event.source || 'manual' }}
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <!-- Recent Workouts Table -->
        <div id="workouts" class="scroll-mt-20" />
        <div
          class="bg-white dark:bg-gray-800 rounded-none sm:rounded-lg shadow-none sm:shadow ring-0 sm:ring-1 ring-gray-200 dark:ring-gray-800 border-y sm:border border-gray-200 dark:border-gray-800 overflow-hidden"
        >
          <div
            class="px-6 py-4 border-b border-gray-200 dark:border-gray-700 flex justify-between items-center"
          >
            <h2 class="text-xl font-semibold text-gray-900 dark:text-white">
              {{ tr('data_recent_workouts', 'Recent Workouts') }}
            </h2>
            <div class="flex gap-2">
              <UButton
                to="/workouts/upload"
                icon="i-heroicons-cloud-arrow-up"
                size="sm"
                color="primary"
                variant="solid"
                class="hidden sm:flex"
              >
                {{ tr('data_upload_fit', 'Upload FIT') }}
              </UButton>
              <button
                :disabled="analyzingWorkouts"
                class="bg-gray-600 hover:bg-gray-700 disabled:bg-gray-400 text-white font-medium py-2 px-3 rounded transition-colors text-sm"
                @click="
                  () => {
                    void analyzeAllWorkouts()
                  }
                "
              >
                <span v-if="analyzingWorkouts">{{ tr('data_analyzing', 'Analyzing...') }}</span>
                <span v-else>{{ tr('data_analyze_last', 'Analyze Last 10') }}</span>
              </button>
            </div>
          </div>

          <div v-if="loading" class="p-8 text-center text-gray-600 dark:text-gray-400">
            {{ tr('data_loading', 'Loading...') }}
          </div>

          <div
            v-else-if="recentWorkouts.length === 0"
            class="p-8 text-center text-gray-600 dark:text-gray-400"
          >
            {{ tr('data_workouts_empty', 'No workouts found. Sync your data to get started.') }}
          </div>

          <div v-else class="overflow-x-auto">
            <table class="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
              <caption class="sr-only">
                {{
                  tr('data_table_workouts_caption', 'Recent workouts')
                }}
              </caption>
              <thead class="bg-gray-50 dark:bg-gray-900">
                <tr>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_date', 'Date') }}
                  </th>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_activity', 'Activity') }}
                  </th>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_type', 'Type') }}
                  </th>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_duration', 'Duration') }}
                  </th>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_load', 'Load') }}
                  </th>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_score', 'Score') }}
                  </th>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_avg_hr', 'Avg HR') }}
                  </th>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_stream_data', 'Stream Data') }}
                  </th>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_ai_analysis', 'AI Analysis') }}
                  </th>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_source', 'Source') }}
                  </th>
                </tr>
              </thead>
              <tbody
                class="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700"
              >
                <tr
                  v-for="workout in recentWorkouts"
                  :key="workout.id"
                  tabindex="0"
                  role="link"
                  class="cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
                  :aria-label="
                    tr('data_open_workout', 'Open workout: {title}', { title: workout.title })
                  "
                  @click="
                    () => {
                      void navigateToWorkout(workout.id)
                    }
                  "
                  @keydown="activateRowNavigation($event, () => navigateToWorkout(workout.id))"
                >
                  <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-900 dark:text-white">
                    {{ formatDate(workout.date) }}
                  </td>
                  <td class="px-6 py-4 text-sm text-gray-900 dark:text-white">
                    {{ workout.title }}
                  </td>
                  <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-600 dark:text-gray-400">
                    {{ workout.type }}
                  </td>
                  <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-600 dark:text-gray-400">
                    {{ formatDuration(workout.durationSec) }}
                  </td>
                  <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-600 dark:text-gray-400">
                    {{ workout.trainingLoad ? Math.round(workout.trainingLoad) : '-' }}
                  </td>
                  <td class="px-6 py-4 whitespace-nowrap text-sm">
                    <span
                      v-if="workout.overallScore"
                      :class="getScoreBadgeClass(workout.overallScore)"
                    >
                      {{ workout.overallScore }}/10
                    </span>
                    <span v-else class="text-gray-400">-</span>
                  </td>
                  <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-600 dark:text-gray-400">
                    {{ workout.averageHr ? workout.averageHr + ' bpm' : '-' }}
                  </td>
                  <td class="px-6 py-4 whitespace-nowrap text-sm">
                    <span
                      v-if="workout.streams?.id || workout.streams?.length"
                      class="text-green-600 dark:text-green-400 flex items-center gap-1"
                    >
                      <UIcon name="i-heroicons-check-circle" class="w-4 h-4" />
                      <span>{{ tr('data_yes', 'Yes') }}</span>
                    </span>
                    <span v-else class="text-gray-400 flex items-center gap-1">
                      <UIcon name="i-heroicons-x-circle" class="w-4 h-4" />
                      <span>{{ tr('data_no', 'No') }}</span>
                    </span>
                  </td>
                  <td class="px-6 py-4 whitespace-nowrap text-sm">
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
                  <td class="px-6 py-4 whitespace-nowrap text-sm">
                    <span :class="getSourceBadgeClass(workout.source)">
                      {{ getWorkoutSourceLabel(workout) }}
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <!-- Workouts Pagination -->
          <div
            v-if="workoutsTotalItems > 0"
            class="px-6 py-4 border-t border-gray-100 dark:border-gray-800 bg-gray-50/30 dark:bg-gray-950/30"
          >
            <div class="flex flex-col-reverse sm:flex-row items-center justify-between gap-4">
              <div
                class="text-[10px] font-black uppercase tracking-widest text-gray-400 text-center sm:text-left"
              >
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
                :total="workoutsTotalItems"
                :items-per-page="workoutsItemsPerPage"
                @update:page="fetchRecentWorkouts"
              />
            </div>
          </div>
        </div>

        <!-- Nutrition Data Table -->
        <div id="nutrition" class="scroll-mt-20" />
        <div
          class="bg-white dark:bg-gray-800 rounded-none sm:rounded-lg shadow-none sm:shadow ring-0 sm:ring-1 ring-gray-200 dark:ring-gray-800 border-y sm:border border-gray-200 dark:border-gray-800 overflow-hidden"
        >
          <div class="px-6 py-4 border-b border-gray-200 dark:border-gray-700">
            <div class="flex justify-between items-center">
              <div>
                <h2 class="text-xl font-semibold text-gray-900 dark:text-white">
                  {{ tr('data_nutrition_title', 'Nutrition Data') }}
                </h2>
                <p class="text-sm text-gray-600 dark:text-gray-400 mt-1">
                  {{ tr('data_nutrition_subtitle', 'Daily calorie and macro tracking from Yazio') }}
                </p>
              </div>
              <button
                :disabled="analyzingNutrition"
                class="bg-gray-600 hover:bg-gray-700 disabled:bg-gray-400 text-white font-medium py-2 px-3 rounded transition-colors text-sm"
                @click="
                  () => {
                    void analyzeAllNutrition()
                  }
                "
              >
                <span v-if="analyzingNutrition">{{ tr('data_analyzing', 'Analyzing...') }}</span>
                <span v-else>{{ tr('data_analyze_last', 'Analyze Last 10') }}</span>
              </button>
            </div>
          </div>

          <div v-if="loading" class="p-8 text-center text-gray-600 dark:text-gray-400">
            {{ tr('data_loading', 'Loading...') }}
          </div>

          <div
            v-else-if="nutritionData.length === 0"
            class="p-8 text-center text-gray-600 dark:text-gray-400"
          >
            {{
              tr(
                'data_nutrition_empty',
                'No nutrition data found. Connect Yazio and sync data to get started.'
              )
            }}
          </div>

          <div v-else class="overflow-x-auto">
            <table class="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
              <caption class="sr-only">
                {{
                  tr('data_table_nutrition_caption', 'Nutrition entries')
                }}
              </caption>
              <thead class="bg-gray-50 dark:bg-gray-900">
                <tr>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_date', 'Date') }}
                  </th>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_calories', 'Calories') }}
                  </th>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_protein', 'Protein') }}
                  </th>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_carbs', 'Carbs') }}
                  </th>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_fat', 'Fat') }}
                  </th>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_water', 'Water') }}
                  </th>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_score', 'Score') }}
                  </th>
                  <th
                    class="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {{ tr('data_col_ai_analysis', 'AI Analysis') }}
                  </th>
                </tr>
              </thead>
              <tbody
                class="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700"
              >
                <tr
                  v-for="nutrition in nutritionData"
                  :key="nutrition.id"
                  tabindex="0"
                  role="link"
                  class="cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
                  :aria-label="
                    tr('data_open_nutrition', 'Open nutrition entry for {date}', {
                      date: formatDate(nutrition.date)
                    })
                  "
                  @click="
                    () => {
                      void navigateToNutrition(nutrition.id)
                    }
                  "
                  @keydown="activateRowNavigation($event, () => navigateToNutrition(nutrition.id))"
                >
                  <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-900 dark:text-white">
                    {{ formatDate(nutrition.date) }}
                  </td>
                  <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-600 dark:text-gray-400">
                    <span v-if="nutrition.calories">
                      {{ nutrition.calories }}
                      <span v-if="nutrition.caloriesGoal" class="text-xs text-gray-500">
                        / {{ nutrition.caloriesGoal }} kcal
                      </span>
                    </span>
                    <span v-else class="text-gray-400">-</span>
                  </td>
                  <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-600 dark:text-gray-400">
                    {{ nutrition.protein ? Math.round(nutrition.protein) + 'g' : '-' }}
                  </td>
                  <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-600 dark:text-gray-400">
                    {{ nutrition.carbs ? Math.round(nutrition.carbs) + 'g' : '-' }}
                  </td>
                  <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-600 dark:text-gray-400">
                    {{ nutrition.fat ? Math.round(nutrition.fat) + 'g' : '-' }}
                  </td>
                  <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-600 dark:text-gray-400">
                    {{ nutrition.waterMl ? (nutrition.waterMl / 1000).toFixed(1) + 'L' : '-' }}
                  </td>
                  <td class="px-6 py-4 whitespace-nowrap text-sm">
                    <span
                      v-if="(nutrition as any).overallScore"
                      :class="getScoreBadgeClass((nutrition as any).overallScore)"
                    >
                      {{ (nutrition as any).overallScore }}/10
                    </span>
                    <span v-else class="text-gray-400">-</span>
                  </td>
                  <td class="px-6 py-4 whitespace-nowrap text-sm">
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
          <div
            v-if="nutritionTotalItems > 0"
            class="px-6 py-4 border-t border-gray-100 dark:border-gray-800 bg-gray-50/30 dark:bg-gray-950/30"
          >
            <div class="flex flex-col-reverse sm:flex-row items-center justify-between gap-4">
              <div
                class="text-[10px] font-black uppercase tracking-widest text-gray-400 text-center sm:text-left"
              >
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
  import { getWorkoutSourceLabel } from '~/utils/workout-source'
  import { formatDistance as formatDist } from '~/utils/metrics'
  import { useTranslate, useTolgee } from '@tolgee/vue'

  const { t } = useTranslate('dashboard')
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
  const loading = ref(true)
  const analyzingWorkouts = ref(false)
  const analyzingNutrition = ref(false)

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

  function formatDistance(meters: number): string {
    return formatDist(meters, userStore.profile?.distanceUnits || 'Kilometers')
  }

  // Fetch data summary
  async function fetchDataSummary() {
    try {
      const [workouts, wellness, planned, nutrition] = await Promise.all([
        $fetch<any, string & {}>('/api/workouts/count').catch((e: unknown) => {
          console.error('Workouts error:', e)
          return { count: 0 }
        }),
        $fetch<any, string & {}>('/api/wellness').catch((e: unknown) => {
          console.error('Wellness error:', e)
          return []
        }),
        $fetch<any, string & {}>('/api/planned-workouts').catch((e: unknown) => {
          console.error('Planned workouts error:', e)
          return []
        }),
        $fetch<any, string & {}>('/api/nutrition').catch((e: unknown) => {
          console.error('Nutrition error:', e)
          return { count: 0, nutrition: [] }
        })
      ])

      dataSummary.value.workouts = workouts?.count || 0
      dataSummary.value.wellness = Array.isArray(wellness) ? wellness.length : 0
      dataSummary.value.plannedWorkouts = Array.isArray(planned) ? planned.length : 0
      dataSummary.value.nutrition = (nutrition as any)?.count || 0
    } catch (error) {
      console.error('Error fetching data summary:', error)
    }
  }

  // Fetch recent workouts
  async function fetchRecentWorkouts() {
    loading.value = true
    try {
      // Fetch total count
      const { count } = await $fetch<any, string & {}>('/api/workouts/count')
      workoutsTotalItems.value = count

      // Fetch current page
      const offset = (workoutsPage.value - 1) * workoutsItemsPerPage
      const workouts = await $fetch<any, string & {}>('/api/workouts', {
        query: {
          limit: workoutsItemsPerPage,
          offset
        }
      })
      recentWorkouts.value = workouts
    } catch (error) {
      console.error('Error fetching workouts:', error)
    } finally {
      loading.value = false
    }
  }

  // Fetch planned workouts
  async function fetchPlannedWorkouts() {
    try {
      const planned = await $fetch<any, string & {}>('/api/planned-workouts')
      plannedWorkoutsTotalItems.value = planned.length
      const start = (plannedWorkoutsPage.value - 1) * plannedWorkoutsItemsPerPage
      const end = start + plannedWorkoutsItemsPerPage
      plannedWorkouts.value = planned.slice(start, end)
    } catch (error) {
      console.error('Error fetching planned workouts:', error)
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

  // Fetch fitness data
  async function fetchFitnessData() {
    try {
      const wellness = await $fetch<any, string & {}>('/api/wellness', {
        query: { limit: 90 }
      })

      // Filter records that have at least some data (not all nulls)
      const withData = wellness.filter(
        (w: any) =>
          w.hrv !== null ||
          w.restingHr !== null ||
          w.recoveryScore !== null ||
          w.sleepScore !== null ||
          w.sleepHours !== null
      )

      // Sort by date descending
      const sorted = withData.sort(
        (a: any, b: any) => new Date(b.date).getTime() - new Date(a.date).getTime()
      )

      fitnessTotalItems.value = sorted.length
      const start = (fitnessPage.value - 1) * fitnessItemsPerPage
      const end = start + fitnessItemsPerPage
      fitnessData.value = sorted.slice(start, end)
    } catch (error) {
      console.error('Error fetching fitness data:', error)
    }
  }

  // Fetch nutrition data
  async function fetchNutritionData() {
    try {
      const response: any = await $fetch<any, string & {}>('/api/nutrition')
      const allNutrition = response.nutrition || []
      nutritionTotalItems.value = allNutrition.length
      const start = (nutritionPage.value - 1) * nutritionItemsPerPage
      const end = start + nutritionItemsPerPage
      nutritionData.value = allNutrition.slice(start, end)
    } catch (error) {
      console.error('Error fetching nutrition data:', error)
      nutritionData.value = []
    }
  }

  // Utility functions
  function formatDate(date: string | Date) {
    const locale = tolgee.value.getLanguage() || 'en'
    return new Date(date).toLocaleDateString(locale, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC'
    })
  }

  function activateRowNavigation(event: KeyboardEvent, navigate: () => void) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      navigate()
    }
  }

  function formatDuration(seconds: number) {
    const hours = Math.floor(seconds / 3600)
    const minutes = Math.floor((seconds % 3600) / 60)
    if (hours > 0) {
      return `${hours}h ${minutes}m`
    }
    return `${minutes}m`
  }

  function getSourceBadgeClass(source: string) {
    const baseClass = 'px-2 py-1 rounded text-xs font-medium'
    if (source === 'intervals') return `${baseClass} bg-blue-100 text-blue-800`
    if (source === 'whoop') return `${baseClass} bg-purple-100 text-purple-800`
    if (source === 'strava') return `${baseClass} bg-orange-100 text-orange-800`
    if (source === 'garmin') return `${baseClass} bg-cyan-100 text-cyan-800`
    return `${baseClass} bg-gray-100 text-gray-800`
  }

  function getAnalysisStatusBadgeClass(status: string | null | undefined) {
    const baseClass = 'px-2 py-1 rounded text-xs font-medium'
    if (status === 'COMPLETED')
      return `${baseClass} bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200`
    if (status === 'PROCESSING')
      return `${baseClass} bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200`
    if (status === 'PENDING')
      return `${baseClass} bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200`
    if (status === 'FAILED')
      return `${baseClass} bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200`
    if (status === 'SKIPPED_EMPTY')
      return `${baseClass} bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400`
    return `${baseClass} bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-300`
  }

  function getAnalysisStatusLabel(status: string | null | undefined) {
    if (status === 'COMPLETED') return `✓ ${tr('data_analysis_complete', 'Complete')}`
    if (status === 'PROCESSING') return `⟳ ${tr('data_analysis_processing', 'Processing')}`
    if (status === 'PENDING') return `⋯ ${tr('data_analysis_pending', 'Pending')}`
    if (status === 'FAILED') return `✗ ${tr('data_analysis_failed', 'Failed')}`
    if (status === 'SKIPPED_EMPTY') return `− ${tr('data_analysis_empty', 'Empty')}`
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
    if (score >= 67)
      return `${baseClass} bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200`
    if (score >= 34)
      return `${baseClass} bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200`
    return `${baseClass} bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200`
  }

  function getSleepScoreClass(score: number) {
    const baseClass = 'px-2 py-1 rounded text-xs font-semibold'
    if (score >= 75)
      return `${baseClass} bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200`
    if (score >= 50)
      return `${baseClass} bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200`
    return `${baseClass} bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200`
  }

  function getScoreBadgeClass(score: number) {
    const baseClass = 'px-2 py-1 rounded text-xs font-semibold'
    if (score >= 8)
      return `${baseClass} bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200`
    if (score >= 6)
      return `${baseClass} bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200`
    if (score >= 4)
      return `${baseClass} bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200`
    return `${baseClass} bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200`
  }

  // Analyze all workouts
  async function analyzeAllWorkouts() {
    analyzingWorkouts.value = true
    try {
      const response: any = await $fetch<any, string & {}>('/api/workouts/analyze-all', {
        method: 'POST'
      })

      toast.add({
        title: tr('data_analysis_started', 'Analysis Started'),
        description: response.message,
        color: 'success',
        icon: 'i-heroicons-check-circle'
      })

      // Refresh the workouts list after a short delay
      setTimeout(async () => {
        await fetchRecentWorkouts()
      }, 2000)
    } catch (error: any) {
      toast.add({
        title: tr('data_analysis_failed_title', 'Analysis Failed'),
        description:
          error.data?.message ||
          error.message ||
          tr('data_analysis_start_failed', 'Failed to start analysis'),
        color: 'error',
        icon: 'i-heroicons-exclamation-circle'
      })
    } finally {
      analyzingWorkouts.value = false
    }
  }

  // Analyze all nutrition records
  async function analyzeAllNutrition() {
    analyzingNutrition.value = true
    try {
      const response: any = await $fetch<any, string & {}>('/api/nutrition/analyze-all', {
        method: 'POST'
      })

      toast.add({
        title: tr('data_analysis_started', 'Analysis Started'),
        description: response.message,
        color: 'success',
        icon: 'i-heroicons-check-circle'
      })

      // Refresh the nutrition list after a short delay
      setTimeout(async () => {
        await fetchNutritionData()
      }, 2000)
    } catch (error: any) {
      toast.add({
        title: tr('data_analysis_failed_title', 'Analysis Failed'),
        description:
          error.data?.message ||
          error.message ||
          tr('data_analysis_start_failed', 'Failed to start analysis'),
        color: 'error',
        icon: 'i-heroicons-exclamation-circle'
      })
    } finally {
      analyzingNutrition.value = false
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

  // Load data on mount
  onMounted(async () => {
    await fetchDataSummary()
    await fetchRecentWorkouts()
    await fetchFitnessData()
    await fetchPlannedWorkouts()
    await fetchEvents()
    await fetchNutritionData()
  })
</script>
