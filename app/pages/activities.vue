<template>
  <UDashboardPanel id="activities" :ui="{ body: 'pb-4 sm:pb-6' }">
    <template #header>
      <UDashboardNavbar :title="$t({ key: 'navigation_coaching_calendar', ns: 'common' })">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <LayoutPageNavbarActions :overflow-items="activitiesOverflowItems">
            <ClientOnly>
              <DashboardTriggerMonitorButton />
            </ClientOnly>

            <UButton
              to="/workouts/upload"
              icon="i-ph-upload-simple-bold"
              color="neutral"
              variant="outline"
              size="sm"
              :aria-label="t('header_upload')"
            >
              <span class="hidden md:inline">{{ t('header_upload') }}</span>
            </UButton>

            <UDropdownMenu :items="activityMenuItems">
              <UButton
                icon="i-ph-dots-three-bold"
                color="neutral"
                variant="outline"
                size="sm"
                :aria-label="t('header_menu_manage')"
              />
            </UDropdownMenu>

            <UButton
              icon="i-ph-arrows-clockwise-bold"
              color="neutral"
              variant="outline"
              size="sm"
              :loading="status === 'pending' || integrationStore.syncingData"
              :aria-label="t('header_refresh')"
              @click="
                () => {
                  void handleRefresh()
                }
              "
            >
              <span class="hidden md:inline">{{ t('header_refresh') }}</span>
            </UButton>

            <UButton
              to="/chat?new=1"
              icon="i-ph-chat-circle-dots-bold"
              color="primary"
              variant="solid"
              size="sm"
              :aria-label="t('header_new_chat')"
            >
              <span class="hidden md:inline">{{ t('header_new_chat') }}</span>
              <span class="md:hidden">{{ t('header_chat') }}</span>
            </UButton>

            <template #mobile>
              <LayoutNavbarIconButton
                icon="i-ph-arrows-clockwise-bold"
                :label="t('header_refresh')"
                :loading="status === 'pending' || integrationStore.syncingData"
                @click="
                  () => {
                    void handleRefresh()
                  }
                "
              />
            </template>
          </LayoutPageNavbarActions>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="h-full flex flex-col">
        <Head>
          <Title>{{ $t({ key: 'navigation_coaching_calendar', ns: 'common' }) }}</Title>
          <Meta name="description" :content="t('meta_description')" />
        </Head>

        <!-- Month on the left, what to do with it on the right -->
        <div class="flex flex-wrap items-center gap-x-1 gap-y-1 px-4 pb-1 pt-2 sm:gap-x-4">
          <div class="-ml-2 flex items-center">
            <UButton
              icon="i-ph-caret-left-bold"
              color="neutral"
              variant="ghost"
              size="sm"
              class="size-11 min-h-11 min-w-11 justify-center"
              :aria-label="t('controls_previous_month')"
              @click="
                () => {
                  void prevMonth()
                }
              "
            />
            <UButton
              icon="i-ph-caret-right-bold"
              color="neutral"
              variant="ghost"
              size="sm"
              class="size-11 min-h-11 min-w-11 justify-center"
              :aria-label="t('controls_next_month')"
              @click="
                () => {
                  void nextMonth()
                }
              "
            />
            <h2 class="ml-1 whitespace-nowrap text-base font-semibold sm:text-lg text-highlighted">
              <span class="sm:hidden">{{ currentMonthShortLabel }}</span>
              <span class="hidden sm:inline">{{ currentMonthLabel }}</span>
            </h2>
            <UIcon
              v-if="status === 'pending'"
              name="i-ph-circle-notch-bold"
              class="ml-2 hidden size-4 animate-spin text-muted sm:block"
            />
            <UButton
              v-if="!isCurrentMonth"
              :label="t('controls_today')"
              size="sm"
              variant="outline"
              color="neutral"
              class="ml-1.5 sm:ml-3"
              @click="
                () => {
                  void goToToday()
                }
              "
            />
          </div>
          <UiGarminCredit
            class="order-last mt-0! basis-full px-1 md:order-none md:basis-auto md:px-0"
          />

          <!-- List View Controls -->
          <div class="ml-auto flex flex-wrap items-center gap-2 sm:gap-3 lg:shrink-0">
            <UInput
              v-if="viewMode === 'list'"
              v-model="tableSearch"
              icon="i-ph-magnifying-glass-bold"
              :placeholder="t('controls_filter_placeholder')"
              :aria-label="t('controls_filter_placeholder')"
              size="sm"
              class="w-48"
              :ui="{ base: 'font-semibold text-xs' }"
            />

            <UDropdownMenu
              v-if="viewMode === 'list'"
              :items="columnMenuItems"
              :content="{ align: 'end' }"
              :disabled="columnMenuItems.length === 0"
            >
              <UButton
                :label="t('controls_columns')"
                color="neutral"
                variant="outline"
                trailing-icon="i-ph-caret-down-bold"
                size="sm"
                :aria-label="t('page_toggle_columns')"
                :disabled="columnMenuItems.length === 0"
              />
            </UDropdownMenu>

            <UButton
              v-if="viewMode === 'calendar'"
              icon="i-ph-stack-bold"
              :color="isWorkoutDrawerVisible ? 'primary' : 'neutral'"
              variant="ghost"
              size="sm"
              class="hidden h-11 min-h-11 min-w-11 shrink-0 justify-center sm:inline-flex"
              :aria-label="t('controls_workout_library')"
              @click="
                () => {
                  void toggleWorkoutDrawerFromHeader()
                }
              "
            >
              <span class="hidden sm:inline">{{ t('page_library') }}</span>
            </UButton>

            <UButton
              v-if="viewMode === 'calendar'"
              icon="i-ph-gear-six-bold"
              color="neutral"
              variant="ghost"
              size="sm"
              class="hidden size-11 min-h-11 min-w-11 sm:inline-flex"
              :aria-label="t('controls_calendar_settings')"
              @click="
                () => {
                  showCalendarSettingsModal = true
                }
              "
            />

            <!-- View Switcher -->
            <div class="flex items-center">
              <UButton
                icon="i-ph-calendar-blank-bold"
                color="neutral"
                :variant="viewMode === 'calendar' ? 'soft' : 'ghost'"
                size="sm"
                class="size-11 min-h-11 min-w-11 justify-center"
                :aria-label="t('controls_view_calendar')"
                @click="
                  () => {
                    viewMode = 'calendar'
                  }
                "
              />
              <UButton
                icon="i-ph-list-bullets-bold"
                color="neutral"
                :variant="viewMode === 'list' ? 'soft' : 'ghost'"
                size="sm"
                class="size-11 min-h-11 min-w-11 justify-center"
                :aria-label="t('controls_view_list')"
                @click="
                  () => {
                    viewMode = 'list'
                  }
                "
              />
            </div>
          </div>
        </div>

        <!-- Content Area -->
        <div
          class="flex-1 overflow-hidden p-4"
          :class="viewMode === 'calendar' && isWorkoutDrawerVisible ? 'pb-28 lg:pb-36' : ''"
        >
          <div v-if="status === 'error'" class="p-4 text-error bg-error/5 rounded-lg">
            {{ t('errors_load_failed') }}
          </div>

          <ClientOnly>
            <!-- Calendar View -->
            <div
              v-if="viewMode === 'calendar'"
              class="overflow-x-hidden overflow-y-auto h-full relative transition-opacity"
              :class="status === 'pending' ? 'opacity-60' : ''"
              :aria-busy="status === 'pending'"
            >
              <!-- Desktop Grid View (hidden on mobile) -->
              <div
                class="hidden lg:grid grid-cols-[104px_repeat(7,minmax(0,1fr))] grid-rows-[max-content] gap-px bg-accented border border-default rounded-lg overflow-hidden"
                :class="showEnergy ? '' : 'min-h-full'"
              >
                <!-- Header Row -->
                <div class="bg-muted p-2 text-xs font-medium text-muted border-b border-default">
                  {{ t('controls_week') }}
                </div>
                <div
                  v-for="day in weekDays"
                  :key="day"
                  class="bg-muted p-2 text-xs font-medium capitalize text-muted border-b border-default text-center"
                >
                  {{ day }}
                </div>

                <!-- Week Rows -->
                <template
                  v-for="({ week, summary }, weekIdx) in orderedCalendarWeeksWithSummary"
                  :key="weekIdx"
                >
                  <CalendarWeekSummary
                    :week-number="week[0] ? getWeekNumber(week[0].date) : 0"
                    :is-current="Boolean(week[0] && isCurrentWeek(week[0].date))"
                    :is-past="isPastWeek(week)"
                    :summary="summary"
                    @open="openWeekZoneDetail(week)"
                  />

                  <!-- Day Cells -->
                  <CalendarDayCell
                    v-for="day in week"
                    :key="day.date.toISOString()"
                    :date="day.date"
                    :activities="day.activities"
                    :is-other-month="day.isOtherMonth"
                    :is-today="isTodayDate(day.date)"
                    :settings="calendarSettings"
                    @day-click="openDay"
                    @activity-click="openActivity"
                    @merge-activity="onMergeActivity"
                    @link-activity="onLinkActivity"
                    @reschedule-activity="onRescheduleActivity"
                    @schedule-template="onScheduleTemplate"
                  />

                  <!-- Energy of the week -->
                  <CalendarMetabolicWave
                    v-if="showEnergy"
                    :week="week"
                    :points="metabolicWaveResponse?.points"
                    :wave-days="metabolicWaveResponse?.days"
                    :status="metabolicWaveStatus"
                    @day-click="openDay"
                  />

                  <!-- Week Spacer -->
                  <div v-if="calendarSettings.showWeekSeparator" class="col-span-8 h-2 bg-muted" />
                </template>
              </div>

              <!-- Mobile List View for Calendar (simplified) -->
              <div class="lg:hidden space-y-4">
                <div
                  v-for="({ week, summary }, weekIdx) in orderedCalendarWeeksWithSummary"
                  :key="'mob-week-' + weekIdx"
                  class="space-y-2"
                >
                  <div
                    class="flex items-center justify-between gap-2 bg-canvas py-2 px-1 border-b border-default sticky top-0 z-10"
                  >
                    <span
                      class="text-xs font-semibold"
                      :class="week[0] && isCurrentWeek(week[0].date) ? 'text-success' : ''"
                    >
                      {{
                        t('page_week_number', { week: week[0] ? getWeekNumber(week[0].date) : '' })
                      }}</span
                    >
                    <div class="flex items-center gap-3 text-xs text-muted">
                      <span v-if="isWeekAhead(summary, isPastWeek(week))">{{
                        $t({ key: 'status_planned', ns: 'a11y' })
                      }}</span>
                      <span>{{
                        weekTotalText(
                          summary.duration,
                          summary.targetDuration,
                          isWeekAhead(summary, isPastWeek(week)),
                          formatDuration
                        )
                      }}</span>
                      <span v-if="summary.distance">{{
                        formatWeekDistance(summary.distance)
                      }}</span>
                      <span class="font-semibold text-highlighted"
                        >{{
                          weekTotalText(
                            summary.tss,
                            summary.targetTss,
                            isWeekAhead(summary, isPastWeek(week)),
                            formatNumber
                          )
                        }}
                        TSS</span
                      >
                    </div>
                  </div>

                  <div
                    v-for="day in week"
                    :key="'mob-day-' + day.date.toISOString()"
                    class="space-y-1"
                  >
                    <div
                      v-if="
                        day.activities.length > 0 || isTodayDate(day.date) || mobileDraggingActivity
                      "
                      :id="isTodayDate(day.date) ? 'mobile-today-anchor' : undefined"
                      :data-mobile-day-key="getDateKey(day.date)"
                      class="flex gap-2 rounded-lg"
                      :class="{
                        'ring-2 ring-primary/25 ring-inset':
                          mobileDragTargetDateKey === getDateKey(day.date) && mobileDraggingActivity
                      }"
                    >
                      <button
                        type="button"
                        class="w-12 shrink-0 self-start rounded-lg pb-2 pt-1 text-center focus-visible:outline-2 focus-visible:outline-primary"
                        @click="openDay(day.date)"
                      >
                        <span class="block text-xs text-muted">
                          {{ formatLocalizedDate(day.date, { weekday: 'short', timeZone: 'UTC' }) }}
                        </span>
                        <span
                          class="w-8 h-8 mx-auto flex items-center justify-center rounded-full text-sm font-semibold mt-0.5"
                          :class="[
                            isTodayDate(day.date)
                              ? 'bg-primary text-inverted'
                              : day.isOtherMonth
                                ? 'text-dimmed'
                                : 'text-default'
                          ]"
                        >
                          {{ formatDateUTC(day.date, 'd') }}
                        </span>
                        <span class="sr-only">{{ t('day_open') }}</span>
                      </button>

                      <div class="min-w-0 flex-1 space-y-1.5 pb-3">
                        <!-- Actual activities -->
                        <div
                          v-for="activity in day.activities.filter(
                            (a) => a.id && a.type !== 'wellness' && !markerIcon(a)
                          )"
                          :key="activity.id"
                          data-mouse-shortcut
                          :draggable="activity.source === 'completed'"
                          class="flex min-h-14 items-center justify-between gap-2 rounded-xl border border-default bg-default py-2 pl-3 pr-1"
                          :class="{
                            'opacity-50': mobileDraggingActivity?.id === activity.id
                          }"
                          @dragstart="draggedRecording = activity"
                          @dragend="draggedRecording = null"
                          @dragover.prevent
                          @drop="dropRecording(activity, day.activities)"
                          @click="
                            () => {
                              void openActivity(activity)
                            }
                          "
                        >
                          <div v-press class="flex min-w-0 flex-1 items-center gap-3">
                            <UiSportIcon
                              :type="activity.type"
                              size="sm"
                              :planned="!calendarText.isDone(activity)"
                            />
                            <div class="min-w-0 flex-1">
                              <div class="line-clamp-2 text-sm font-medium text-highlighted">
                                {{ activity.title }}
                              </div>

                              <div class="flex flex-wrap items-center gap-x-1 text-xs text-muted">
                                <span class="tabular-nums">{{ mobileFacts(activity) }}</span>
                                <span
                                  v-if="calendarText.isMissedOrSkipped(activity)"
                                  class="font-medium"
                                  :class="activity.status === 'missed' ? 'text-error' : ''"
                                >
                                  · {{ $t({ key: calendarText.statusKey(activity)!, ns: 'a11y' }) }}
                                </span>
                              </div>
                            </div>
                            <template v-if="calendarText.isDone(activity)">
                              <UIcon name="i-ph-check-bold" class="size-4 shrink-0 text-success" />
                              <span class="sr-only">{{
                                $t({ key: 'status_completed', ns: 'a11y' })
                              }}</span>
                            </template>
                          </div>
                          <div class="flex shrink-0 items-center">
                            <UButton
                              v-if="canCompare(activity)"
                              :icon="
                                isWorkoutInComparison(activity.id)
                                  ? 'i-ph-check-bold'
                                  : 'i-ph-git-diff-bold'
                              "
                              color="neutral"
                              :variant="isWorkoutInComparison(activity.id) ? 'soft' : 'ghost'"
                              size="sm"
                              class="hidden size-11 min-h-11 min-w-11 sm:inline-flex"
                              :aria-label="
                                isWorkoutInComparison(activity.id)
                                  ? t('controls_remove_comparison')
                                  : t('controls_add_comparison')
                              "
                              @click.stop="toggleWorkoutComparison(activity)"
                            />
                            <MiniWorkoutChart
                              v-if="hasActivityChartPreview(activity)"
                              :workout="activity"
                              :sport-settings="getActivityZones(activity)"
                              :preference="getActivityChartPreference(activity)"
                              class="hidden sm:block w-12 h-8 opacity-75"
                            />
                            <UButton
                              v-if="isMobileDraggableActivity(activity)"
                              icon="i-ph-dots-six-vertical-bold"
                              color="neutral"
                              variant="ghost"
                              size="sm"
                              class="size-11 min-h-11 min-w-11 touch-none text-dimmed"
                              :aria-label="t('controls_drag_reschedule')"
                              @click.stop.prevent="openActivity(activity)"
                              @touchstart.stop.prevent="onMobileActivityDragStart($event, activity)"
                              @touchmove.stop.prevent="onMobileActivityDragMove($event)"
                              @touchend.stop.prevent="onMobileActivityDragEnd"
                              @touchcancel.stop.prevent="onMobileActivityDragCancel"
                            />
                          </div>
                        </div>

                        <!-- Notes, personal bests and thresholds are remarks, not sessions. -->
                        <button
                          v-for="marker in dayMarkers(day)"
                          :key="marker.id"
                          type="button"
                          class="flex min-h-8 w-full items-center gap-2 px-1 text-left text-xs text-toned"
                          @click="
                            () => {
                              void openActivity(marker)
                            }
                          "
                        >
                          <UIcon :name="markerIcon(marker)!" class="size-4 shrink-0 text-muted" />
                          <span class="truncate">{{ milestoneTitle(marker) }}</span>
                        </button>
                        <details
                          v-if="dayBests(day).length > 1"
                          class="group px-1 text-xs text-toned"
                        >
                          <summary class="flex min-h-8 cursor-pointer list-none items-center gap-2">
                            <UIcon name="i-ph-trophy-bold" class="size-4 shrink-0 text-muted" />
                            {{ t('page_personal_bests', { count: dayBests(day).length }) }}
                            <UIcon
                              name="i-ph-caret-down-bold"
                              class="size-3 text-muted transition-transform group-open:rotate-180"
                            />
                          </summary>
                          <button
                            v-for="best in dayBests(day)"
                            :key="best.id"
                            type="button"
                            class="block min-h-8 w-full truncate pl-6 text-left"
                            @click="
                              () => {
                                void openActivity(best)
                              }
                            "
                          >
                            {{ milestoneTitle(best) }}
                          </button>
                        </details>

                        <div
                          v-if="
                            mobileDraggingActivity &&
                            day.activities.filter((a) => a.id && a.type !== 'wellness').length === 0
                          "
                          class="p-2 rounded-lg border border-dashed border-primary/25 text-2xs text-primary"
                        >
                          {{ t('page_drop_workout') }}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <!-- List View -->
            <div
              v-else
              class="bg-default rounded-xl border border-default overflow-x-auto h-full flex flex-col"
            >
              <UTable
                ref="table"
                v-model:column-visibility="columnVisibility"
                :data="sortedActivities"
                :columns="availableColumns"
                :loading="status === 'pending'"
                class="flex-1 w-full"
                :empty="t(tableSearch.trim() ? 'page_empty_search' : 'page_empty_month')"
                :ui="{
                  root: 'w-full',
                  base: 'w-full table-auto',
                  th: 'text-left text-xs font-medium text-muted sticky top-0 bg-muted z-10 px-4 py-3 border-b border-default',
                  td: 'text-sm text-highlighted cursor-pointer px-4 py-3',
                  tbody: 'divide-y divide-default'
                }"
                @select="(_, row) => openActivity(row.original)"
              >
                <template #type-cell="{ row }">
                  <div class="flex items-center gap-2">
                    <UIcon
                      v-if="markerIcon(row.original)"
                      :name="markerIcon(row.original)!"
                      class="size-6 shrink-0 text-muted"
                    />
                    <UiSportIcon
                      v-else
                      :type="row.original.type"
                      size="sm"
                      :planned="row.original.source === 'planned'"
                    />
                    <span class="hidden sm:inline">{{ activityTypeLabel(row.original.type) }}</span>
                  </div>
                </template>

                <template #date-cell="{ row }">
                  <div class="whitespace-nowrap">
                    {{ formatActivityDateForList(row.original) }}
                  </div>
                </template>

                <template #chart-cell="{ row }">
                  <div v-if="hasActivityChartPreview(row.original)" class="w-24 h-10">
                    <MiniWorkoutChart
                      :workout="row.original"
                      :sport-settings="getActivityZones(row.original)"
                      :preference="getActivityChartPreference(row.original)"
                    />
                  </div>
                  <span v-else class="text-muted text-xs">-</span>
                </template>

                <template #title-cell="{ row }">
                  <div class="flex items-center gap-2">
                    <div class="max-w-xs truncate" :title="row.original.title">
                      {{ row.original.title }}
                    </div>
                    <UButton
                      v-if="canCompare(row.original)"
                      :aria-label="$t({ key: 'a11y_compare', ns: 'common' })"
                      :icon="
                        isWorkoutInComparison(row.original.id)
                          ? 'i-ph-check-bold'
                          : 'i-ph-git-diff-bold'
                      "
                      color="neutral"
                      :variant="isWorkoutInComparison(row.original.id) ? 'soft' : 'ghost'"
                      size="xs"
                      @click.stop="toggleWorkoutComparison(row.original)"
                    />
                  </div>
                </template>

                <template #duration-cell="{ row }">
                  <span v-if="row.original.duration || row.original.plannedDuration">
                    {{
                      formatDurationCompact(
                        row.original.duration || row.original.plannedDuration || 0
                      )
                    }}
                  </span>
                  <span v-else class="text-muted">-</span>
                </template>

                <template #distance-cell="{ row }">
                  <span
                    v-if="row.original.distance || row.original.plannedDistance"
                    class="whitespace-nowrap"
                  >
                    {{ formatDistance(row.original.distance || row.original.plannedDistance || 0) }}
                  </span>
                  <span v-else class="text-muted">-</span>
                </template>

                <template #averageHr-cell="{ row }">
                  <span v-if="row.original.averageHr" class="flex items-center gap-1 text-error">
                    <UIcon name="i-ph-heart-bold" class="w-3.5 h-3.5" />
                    <span class="font-medium">{{ Math.round(row.original.averageHr) }}</span>
                  </span>
                  <span v-else class="text-muted">-</span>
                </template>

                <template #intensity-cell="{ row }">
                  <span v-if="row.original.intensity != null">
                    {{ formatNumber(row.original.intensity * 100) }}%
                  </span>
                  <span v-else class="text-muted">-</span>
                </template>

                <template #tss-cell="{ row }">
                  <span v-if="calendarText.loadText(row.original)">
                    {{ calendarText.loadText(row.original).replace(/ TSS$/, '') }}
                  </span>
                  <span v-else class="text-muted">-</span>
                </template>

                <template #rpe-cell="{ row }">
                  <span v-if="row.original.rpe"> {{ row.original.rpe }}/10 </span>
                  <span v-else class="text-muted">-</span>
                </template>

                <template #trainingLoad-cell="{ row }">
                  <span v-if="row.original.trainingLoad">
                    {{ formatNumber(row.original.trainingLoad) }}
                  </span>
                  <span v-else class="text-muted">-</span>
                </template>

                <template #trimp-cell="{ row }">
                  <span v-if="row.original.trimp">
                    {{ Math.round(row.original.trimp) }}
                  </span>
                  <span v-else class="text-muted">-</span>
                </template>

                <template #sessionRpe-cell="{ row }">
                  <span v-if="row.original.sessionRpe">
                    {{ row.original.sessionRpe }}
                  </span>
                  <span v-else class="text-muted">-</span>
                </template>

                <template #feel-cell="{ row }">
                  <span v-if="row.original.feel"> {{ row.original.feel }}/5 </span>
                  <span v-else class="text-muted">-</span>
                </template>
                <template #averageWatts-cell="{ row }">
                  <span v-if="row.original.averageWatts" class="font-medium">
                    {{ Math.round(row.original.averageWatts) }} W
                  </span>
                  <span v-else class="text-muted">-</span>
                </template>

                <template #normalizedPower-cell="{ row }">
                  <span v-if="row.original.normalizedPower" class="font-medium">
                    {{ Math.round(row.original.normalizedPower) }} W
                  </span>
                  <span v-else class="text-muted">-</span>
                </template>

                <template #weightedAvgWatts-cell="{ row }">
                  <span v-if="row.original.weightedAvgWatts" class="font-medium">
                    {{ Math.round(row.original.weightedAvgWatts) }} W
                  </span>
                  <span v-else class="text-muted">-</span>
                </template>

                <template #kilojoules-cell="{ row }">
                  <span v-if="row.original.kilojoules">
                    {{ formatNumber(row.original.kilojoules) }} kJ
                  </span>
                  <span v-else class="text-muted">-</span>
                </template>

                <template #calories-cell="{ row }">
                  <span v-if="row.original.calories">
                    {{ formatNumber(row.original.calories) }} kcal
                  </span>
                  <span v-else class="text-muted">-</span>
                </template>

                <template #elapsedTime-cell="{ row }">
                  <span v-if="row.original.elapsedTime">
                    {{ formatDurationCompact(row.original.elapsedTime) }}
                  </span>
                  <span v-else class="text-muted">-</span>
                </template>

                <template #deviceName-cell="{ row }">
                  <span v-if="row.original.deviceName" class="text-xs">
                    {{ row.original.deviceName }}
                  </span>
                  <span v-else class="text-muted">-</span>
                </template>

                <template #commute-cell="{ row }">
                  <UBadge v-if="row.original.commute" color="info" variant="subtle" size="xs">
                    {{ t('page_commute') }}
                  </UBadge>
                  <span v-else class="text-muted">-</span>
                </template>

                <template #isPrivate-cell="{ row }">
                  <UIcon
                    v-if="row.original.isPrivate"
                    name="i-ph-lock-simple-bold"
                    class="text-muted"
                  />
                  <span v-else class="text-muted">-</span>
                </template>

                <template #gearId-cell="{ row }">
                  <span v-if="row.original.gearId" class="text-xs">
                    {{ row.original.gearId }}
                  </span>
                  <span v-else class="text-muted">-</span>
                </template>

                <template #source-cell="{ row }">
                  <UBadge
                    :color="row.original.source === 'completed' ? 'success' : 'neutral'"
                    variant="subtle"
                    size="xs"
                  >
                    {{
                      row.original.source === 'completed'
                        ? t('page_source_completed')
                        : row.original.status === 'note'
                          ? t('page_source_note')
                          : t('page_source_planned')
                    }}
                  </UBadge>
                </template>

                <template #status-cell="{ row }">
                  <span v-if="row.original.status === 'note'" class="text-muted text-xs">-</span>
                  <UBadge
                    v-else
                    :color="
                      row.original.status === 'completed' ||
                      row.original.status === 'completed_plan'
                        ? 'success'
                        : row.original.status === 'missed'
                          ? 'error'
                          : 'neutral'
                    "
                    variant="subtle"
                    size="xs"
                  >
                    {{ enumLabel(row.original.status) }}
                  </UBadge>
                </template>
              </UTable>
            </div>
          </ClientOnly>
        </div>
      </div>
    </template>
  </UDashboardPanel>

  <!-- Before the dialogs, because they open on top of the opened day. -->
  <CalendarDayPanel
    v-model:open="showDayPanel"
    :day="openedDay"
    :has-previous="openedDayIndex > 0"
    :has-next="openedDayIndex < calendarDays.length - 1"
    :nutrition-enabled="nutritionEnabled"
    :streams-error="streamsError"
    :streams="streamsMap"
    :zones-for="getActivityZones"
    :chart-preference-for="getActivityChartPreference"
    :saving-activity-id="savingToLibraryId"
    @retry-streams="retryStreams"
    @step="stepDay"
    @activity-click="openActivity"
    @wellness-click="openWellnessModal"
    @nutrition-click="openNutrition"
    @merge-activity="onMergeActivity"
    @save-to-library="saveActivityToLibrary"
    @open-library="openLibraryFromDay"
    @log-activity="openLogActivity"
  />

  <!-- Modals -->
  <PlannedWorkoutModal
    v-model="showPlannedWorkoutModal"
    :planned-workout="selectedPlannedWorkout"
    :user-ftp="userStore.currentFtp"
    :all-sport-settings="allSportSettings"
    :saving-to-library="savingToLibraryId === selectedPlannedWorkout?.id"
    @completed="handlePlannedWorkoutCompleted"
    @deleted="handlePlannedWorkoutDeleted"
    @save-to-library="savePlannedWorkoutToLibrary"
  />

  <WorkoutQuickViewModal
    v-model="showWorkoutModal"
    :workout="selectedWorkout"
    @deleted="handleWorkoutDeleted"
    @updated="() => refresh()"
  />

  <LogActivityModal
    v-model:open="showLogActivityModal"
    :date="logActivityDay"
    :default-type="latestWorkoutType(activities.filter((a) => a.source === 'completed'))"
    @created="() => refresh()"
  />

  <DeduplicateModal v-model:open="showDeduplicateModal" @updated="() => refresh()" />

  <BulkDeleteModal v-model="showBulkDeleteModal" @deleted="refresh" />

  <WellnessModal
    v-if="showWellnessModal"
    v-model:open="showWellnessModal"
    :date="selectedWellnessDate"
    @saved="() => refresh()"
  />

  <WeeklyZoneDetailModal
    v-model="showWeekZoneModal"
    :week-data="selectedWeekData"
    :user-zones="userZones"
    :streams-error="streamsError"
    :streams="selectedWeekStreams"
    :streams-loading="streamsLoading"
    :ftp="userStore.currentFtp"
    @retry-streams="retryStreams"
  />

  <CalendarNoteModal v-model:open="showCalendarNoteModal" :note="selectedCalendarNote" />

  <UiSaveModal
    v-model:open="showMergeModal"
    :saving="isMerging"
    :title="t('page_merge_title')"
    :description="t('page_merge_description')"
  >
    <template #body>
      <p class="text-default">
        {{ t('page_merge_confirm', { source: mergeSource?.title, target: mergeTarget?.title }) }}
      </p>
      <p class="mt-2 text-sm text-muted">
        {{ t('page_merge_note') }}
      </p>
    </template>

    <template #footer>
      <div class="flex justify-end gap-3 w-full">
        <UButton
          color="neutral"
          variant="outline"
          :disabled="isMerging"
          @click="
            () => {
              showMergeModal = false
            }
          "
          >{{ t('page_cancel') }}</UButton
        >
        <UButton
          color="primary"
          :loading="isMerging"
          @click="
            () => {
              void confirmMerge()
            }
          "
          >{{ t('page_merge_submit') }}</UButton
        >
      </div>
    </template>
  </UiSaveModal>

  <UiSaveModal
    v-model:open="showLinkModal"
    :saving="isLinking"
    :title="t('page_link_title')"
    :description="t('page_link_description')"
  >
    <template #body>
      <p class="text-default">
        {{
          t('page_link_confirm', { planned: linkPlanned?.title, completed: linkCompleted?.title })
        }}
      </p>
    </template>

    <template #footer>
      <div class="flex justify-end gap-3 w-full">
        <UButton
          color="neutral"
          variant="outline"
          :disabled="isLinking"
          @click="
            () => {
              showLinkModal = false
            }
          "
          >{{ t('page_cancel') }}</UButton
        >
        <UButton
          color="primary"
          :loading="isLinking"
          @click="
            () => {
              void confirmLink()
            }
          "
          >{{ t('page_link_submit') }}</UButton
        >
      </div>
    </template>
  </UiSaveModal>

  <UiSaveModal
    v-if="showMatcherModal"
    v-model:open="showMatcherModal"
    :saving="isMatching"
    :title="t('page_matcher_title')"
    :description="t('page_matcher_description')"
    :ui="{ content: 'sm:max-w-4xl' }"
  >
    <template #body>
      <WorkoutMatcher
        v-model:matching="isMatching"
        :completed-workouts="unlinkedCompletedWorkouts"
        :planned-workouts="unlinkedPlannedWorkouts"
        @matched="onWorkoutsMatched"
        @stale="() => void refresh()"
        @cancel="showMatcherModal = false"
      />
    </template>
  </UiSaveModal>

  <CalendarSettingsModal v-model:open="showCalendarSettingsModal" />

  <MilestoneModal v-model:open="showMilestoneModal" :milestone="selectedMilestone" />

  <ClientOnly>
    <PlanArchitectWorkoutDrawer
      v-if="viewMode === 'calendar' && isWorkoutDrawerVisible"
      :open="isWorkoutDrawerOpen"
      :templates="workoutTemplates || []"
      :loading="workoutTemplateStatus === 'pending'"
      :error="workoutTemplateStatus === 'error'"
      :library-source="workoutLibrarySource"
      :is-coaching-mode="isCoachingLibraryMode"
      allow-calendar-target
      :schedule-targets="workoutDrawerScheduleTargets"
      class="z-[70]"
      @toggle="toggleWorkoutDrawerCollapsed"
      @created="refreshWorkoutTemplates"
      @update:library-source="workoutLibrarySource = $event"
      @open-calendar-picker="openTemplateCalendarPicker"
      @schedule-template="onQuickScheduleTemplate"
    />
  </ClientOnly>

  <UModal
    v-model:open="showTemplateCalendarPicker"
    :title="t('page_schedule_title')"
    :description="t('page_schedule_description')"
  >
    <template #body>
      <div class="space-y-4">
        <div v-if="calendarPickerTemplate" class="rounded-xl border border-default px-3 py-2.5">
          <div class="text-xs font-medium text-muted">
            {{ t('page_library_item') }}
          </div>
          <div class="mt-1 text-sm font-semibold text-highlighted">
            {{ calendarPickerTemplate.title }}
          </div>
        </div>

        <div class="flex justify-center">
          <UCalendar v-model="calendarPickerDate" />
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          color="neutral"
          variant="outline"
          @click="
            () => {
              showTemplateCalendarPicker = false
            }
          "
        >
          {{ t('page_cancel') }}
        </UButton>
        <UButton
          color="primary"
          :loading="isSchedulingTemplate"
          :disabled="!calendarPickerTemplate || !calendarPickerDate"
          @click="
            () => {
              void confirmTemplateCalendarPicker()
            }
          "
        >
          {{ t('page_add_to_day') }}
        </UButton>
      </div>
    </template>
  </UModal>

  <WorkoutsWorkoutComparisonDock />
</template>

<script setup lang="ts">
  import { createWorkoutLibrarySaver } from '~/utils/workout-library-copy'
  import { searchKey } from '~/utils/search-key'
  import { useEnumLabel } from '~/composables/useEnumLabel'
  import { useTranslate } from '@tolgee/vue'
  import { pendingSyncTextKey } from '~/utils/planned-workout-sync'
  import { nextTick } from 'vue'
  import { useStorage } from '@vueuse/core'
  import { CalendarDate, getLocalTimeZone, type DateValue } from '@internationalized/date'
  import type { CalendarActivity } from '~/types/calendar'
  import { isOutOfTraining } from '~~/shared/training-load'
  import { getLinkedPlans, getWeekSummary, isWeekAhead } from '~/composables/useWeekSummary'
  import { latestWorkoutType } from '~/composables/useWorkoutTypeOptions'
  import LogActivityModal from '~/components/workouts/LogActivityModal.vue'
  import WorkoutMatcher from '~/components/workouts/WorkoutMatcher.vue'
  import MiniWorkoutChart from '~/components/workouts/MiniWorkoutChart.vue'
  import DeduplicateModal from '~/components/activities/DeduplicateModal.vue'
  import BulkDeleteModal from '~/components/workouts/BulkDeleteModal.vue'
  import CalendarMetabolicWave from '~/components/activities/CalendarMetabolicWave.vue'
  import CalendarDayPanel from '~/components/activities/CalendarDayPanel.vue'
  import CalendarWeekSummary from '~/components/activities/CalendarWeekSummary.vue'
  import CalendarSettingsModal from '~/components/activities/CalendarSettingsModal.vue'
  import MilestoneModal from '~/components/activities/MilestoneModal.vue'
  import PlanArchitectWorkoutDrawer from '~/components/plans/PlanArchitectWorkoutDrawer.vue'
  import { useCalendarListDates } from '~/composables/useCalendarActivity'
  import { getDefaultSportSettings, getSportSettingsForActivity } from '~/utils/sportSettings'
  import { resolveCalendarSettings } from '~/utils/calendar-settings'
  import { getWorkoutChartPreference } from '~/utils/workoutChartContext'
  import {
    getCalendarActivityDateKey,
    getCalendarWeekNumber,
    isSameCalendarMonth,
    isSameCalendarWeek,
    shiftCalendarMonth
  } from '~/utils/calendar'
  import {
    getStructuredWorkoutObject,
    hasStructuredWorkoutPreviewData
  } from '~/utils/structuredWorkout'
  import {
    convertDistance,
    formatDistance as formatDist,
    getDistanceUnitLabel
  } from '~/utils/metrics'

  const { activityTypeLabel, enumLabel } = useEnumLabel()
  const { serverError } = useServerMessage()

  const { t } = useTranslate('activities')
  const { t: tWorkout } = useTranslate('workout')
  const { t: tPlanned } = useTranslate('planned-workout')
  const { milestoneTitle } = useMilestoneText()
  const { distanceUnit } = useDistanceUnits()
  const { formatLocalizedDate } = useLocalizedDate()

  definePageMeta({
    middleware: 'auth',
    layout: 'default'
  })

  const integrationStore = useIntegrationStore()
  const comparisonStore = useWorkoutComparisonStore()
  const userStore = useUserStore()
  const toast = useToast()
  const nutritionEnabled = computed(
    () =>
      userStore.profile?.nutritionTrackingEnabled !== false &&
      userStore.user?.nutritionTrackingEnabled !== false
  )

  const calendarSettings = computed(() =>
    resolveCalendarSettings(userStore.user?.dashboardSettings?.activityCalendar)
  )

  const showCalendarSettingsModal = ref(false)
  const { formatDateUTC } = useFormat()
  const { localDay, timezone } = useAthleteDay()
  const { getActivityTimestamp, formatActivityDateForList } = useCalendarListDates(timezone)
  const { onTaskCompleted } = useUserRunsState()

  function isWorkoutInComparison(workoutId: string) {
    return comparisonStore.isSelected(workoutId)
  }

  // Notes, personal bests and planned sessions have no recorded data to compare.
  function canCompare(activity: any) {
    return Boolean(activity?.id) && activity.source === 'completed'
  }

  function toggleWorkoutComparison(activity: any) {
    if (!activity?.id) return

    comparisonStore.toggleWorkout({
      id: activity.id,
      title: activity.title || 'Workout',
      type: activity.type || null,
      date: activity.date || null,
      athleteName: userStore.profile?.name || userStore.user?.email || 'Athlete'
    })
  }

  // Auto-refresh when relevant background tasks complete
  const REFRESH_TASKS = [
    'ingest-strava',
    'ingest-rouvy',
    'ingest-intervals',
    'ingest-fit-file',
    'ingest-hevy',
    'ingest-all',
    'generate-structured-workout',
    'generate-weekly-plan',
    'generate-training-block',
    'adapt-training-plan'
  ]

  // Modal state
  const showDeduplicateModal = ref(false)
  const showBulkDeleteModal = ref(false)
  const showPlannedWorkoutModal = ref(false)
  const selectedPlannedWorkout = ref<any>(null)
  const showWorkoutModal = ref(false)

  const selectedWorkout = ref<any>(null)
  const showWellnessModal = ref(false)
  const selectedWellnessDate = ref<Date | null>(null)
  const showWeekZoneModal = ref(false)
  const selectedWeekStart = ref<number>()

  const showMergeModal = ref(false)
  const mergeSource = ref<CalendarActivity | null>(null)
  const mergeTarget = ref<CalendarActivity | null>(null)
  const isMerging = ref(false)
  const showMatcherModal = ref(false)
  const isMatching = ref(false)
  const showMilestoneModal = ref(false)
  const selectedMilestone = ref<CalendarActivity | null>(null)

  const showLinkModal = ref(false)
  const linkPlanned = ref<CalendarActivity | null>(null)
  const linkCompleted = ref<CalendarActivity | null>(null)
  const isLinking = ref(false)
  const showTemplateCalendarPicker = ref(false)
  const calendarPickerTemplate = ref<any | null>(null)
  const calendarPickerDate = ref<any>(null)
  const isWorkoutDrawerVisible = ref(false)
  const isWorkoutDrawerOpen = ref(true)
  const savingToLibraryId = ref<string | null>(null)
  const { source: workoutLibrarySource, isCoachingMode: isCoachingLibraryMode } = useLibrarySource(
    'activities-workout-drawer'
  )

  const {
    data: workoutTemplates,
    status: workoutTemplateStatus,
    refresh: refreshWorkoutTemplates
  } = (useLazyFetch as any)('/api/library/workouts', {
    server: false,
    immediate: false,
    watch: false,
    default: () => [] as any[],
    query: computed(() => ({
      scope: workoutLibrarySource.value
    }))
  }) as any

  watch(
    [isWorkoutDrawerVisible, workoutLibrarySource],
    ([visible]) => {
      if (visible) {
        void refreshWorkoutTemplates()
      }
    },
    { immediate: true }
  )

  const activityMenuItems = computed(() => {
    const isTReady = typeof t.value === 'function'
    const items = []

    items.push({
      label: tWorkout.value('log_title'),
      icon: 'i-ph-plus-bold',
      onSelect: () => openLogActivity()
    })

    items.push({
      label: isTReady ? t.value('header_menu_deduplicate') : 'Deduplicate',
      icon: 'i-ph-copy-bold',
      onSelect: () => {
        showDeduplicateModal.value = true
      }
    })

    items.push({
      label: isTReady ? t.value('header_menu_link_workouts') : 'Link Workouts',
      icon: 'i-ph-link-bold',
      onSelect: () => {
        showMatcherModal.value = true
      }
    })

    items.push({
      label: isTReady ? t.value('header_menu_manage') : 'Manage',
      icon: 'i-ph-trash-bold',
      onSelect: () => {
        showBulkDeleteModal.value = true
      }
    })

    return [items]
  })

  const { toggle: toggleTriggerMonitor } = useTriggerMonitor()

  const activitiesOverflowItems = computed(() => {
    const isTReady = typeof t.value === 'function'
    const items = [
      {
        label: isTReady ? t.value('navbar_tasks') : 'Tasks',
        icon: 'i-ph-queue-bold',
        onSelect: () => toggleTriggerMonitor()
      },
      {
        label: isTReady ? t.value('header_upload') : 'Upload',
        icon: 'i-ph-upload-simple-bold',
        to: '/workouts/upload'
      },
      ...(activityMenuItems.value[0] || []),
      ...(viewMode.value === 'calendar'
        ? [
            {
              label: isTReady ? t.value('controls_workout_library') : 'Workout library',
              icon: 'i-ph-stack-bold',
              onSelect: () => toggleWorkoutDrawerFromHeader()
            },
            {
              label: isTReady ? t.value('controls_calendar_settings') : 'Calendar settings',
              icon: 'i-ph-gear-six-bold',
              onSelect: () => {
                showCalendarSettingsModal.value = true
              }
            }
          ]
        : [])
    ]
    return [items]
  })

  const currentDate = useCalendarDate(localDay)
  const viewMode = ref<'calendar' | 'list'>('calendar')
  const mobileDraggingActivity = ref<{ id: string; source: string; date: string | Date } | null>(
    null
  )
  const mobileDragTargetDateKey = ref<string | null>(null)
  const weekDays = computed(() => {
    const isTReady = typeof t.value === 'function'
    return [
      isTReady ? t.value('controls_days_mon') : 'Mon',
      isTReady ? t.value('controls_days_tue') : 'Tue',
      isTReady ? t.value('controls_days_wed') : 'Wed',
      isTReady ? t.value('controls_days_thu') : 'Thu',
      isTReady ? t.value('controls_days_fri') : 'Fri',
      isTReady ? t.value('controls_days_sat') : 'Sat',
      isTReady ? t.value('controls_days_sun') : 'Sun'
    ]
  })

  const calendarRange = computed(() => {
    // Manual UTC start/end calculation to match calendarWeeks
    const year = currentDate.value.getUTCFullYear()
    const month = currentDate.value.getUTCMonth()
    const monthStart = new Date(Date.UTC(year, month, 1))

    // Start of week (Monday)
    const dayOfWeek = monthStart.getUTCDay()
    const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek
    const start = new Date(monthStart)
    start.setUTCDate(monthStart.getUTCDate() + diffToMonday)

    // End of month -> End of week
    const monthEnd = new Date(Date.UTC(year, month + 1, 0))
    const endDayOfWeek = monthEnd.getUTCDay()
    const diffToSunday = endDayOfWeek === 0 ? 0 : 7 - endDayOfWeek
    const end = new Date(monthEnd)
    end.setUTCDate(monthEnd.getUTCDate() + diffToSunday)

    return {
      startDate: formatDateUTC(start, 'yyyy-MM-dd'),
      endDate: formatDateUTC(end, 'yyyy-MM-dd')
    }
  })

  const showDayPanel = ref(false)
  const nutritionMonth = ref<string>()
  watch(
    showDayPanel,
    (open) => {
      if (open) nutritionMonth.value = calendarRange.value.startDate
    },
    { flush: 'sync' }
  )
  const includeNutrition = computed(
    () =>
      nutritionEnabled.value &&
      (calendarSettings.value.showNutrition ||
        calendarSettings.value.showFuelState ||
        nutritionMonth.value === calendarRange.value.startDate)
  )
  // API Fetch
  const {
    data: calendarResponse,
    status,
    refresh
  } = (useFetch as any)('/api/calendar', {
    query: computed(() => ({ ...calendarRange.value, includeNutrition: includeNutrition.value }))
  }) as any

  const activities = computed(() => {
    if (!calendarResponse.value) return []
    const { activities: rawActivities } = calendarResponse.value

    return (Array.isArray(rawActivities) ? rawActivities : []).map((a: any) => {
      const dateKey = getCalendarActivityDateKey(a, timezone.value)
      return {
        ...a,
        ...dayValues(dateKey)
      }
    })
  })

  function dayValues(dateKey: string) {
    const { nutritionByDate, wellnessByDate } = calendarResponse.value || {}
    return {
      nutrition: nutritionByDate?.[dateKey] || null,
      wellness: wellnessByDate?.[dateKey] || null
    }
  }

  /** Whether an entry falls on one of the days, given as yyyy-MM-dd. A note can last several. */
  function isWithinDays(activity: CalendarActivity, first: string, last: string) {
    const start = getCalendarActivityDateKey(activity, timezone.value)
    const noteEnd = activity.source === 'note' && (activity.displayEndDate || activity.endDate)
    const end = noteEnd ? formatDateUTC(noteEnd, 'yyyy-MM-dd') : start
    return start <= last && end >= first
  }

  async function safeRefresh() {
    try {
      await refresh()
    } catch (error) {
      console.error('[activities] refresh failed', error)
    }
  }

  REFRESH_TASKS.forEach((task) => {
    onTaskCompleted(task, () => safeRefresh())
  })

  const showEnergy = computed(
    () => nutritionEnabled.value && calendarSettings.value.showMetabolicWave
  )

  // The server says what is planned and what is missed, so a new day needs a new answer.
  watch(localDay, () => safeRefresh())

  // Metabolic Wave Fetch (Consolidated to fix N+1)
  // Forwards the visitor's cookies during server rendering; plain $fetch does not (401 on reload).
  const requestFetch = useRequestFetch() as any
  const {
    data: metabolicWaveResponse,
    status: metabolicWaveStatus,
    refresh: refreshMetabolicWave
  } = useAsyncData(
    'metabolic-wave',
    async () => {
      if (!showEnergy.value) return null
      return requestFetch('/api/nutrition/metabolic-wave', {
        query: { ...calendarRange.value, compact: true }
      })
    },
    { watch: [currentDate, showEnergy] }
  )

  useActivityRealtime(async () => {
    void refreshQuickView()
    await safeRefresh()
    if (showEnergy.value) {
      try {
        await refreshMetabolicWave()
      } catch (error) {
        console.error('[activities] metabolic wave refresh failed', error)
      }
    }
  })

  // Reuse sport settings already loaded into userStore by the default layout
  if (!userStore.profile) {
    void userStore.fetchProfile()
  }

  const allSportSettings = computed(() => userStore.profile?.sportSettings || [])

  const userZones = computed(() => {
    const defaultProfile = getDefaultSportSettings(allSportSettings.value)
    return {
      hrZones: defaultProfile?.hrZones || getDefaultHrZones(),
      powerZones: defaultProfile?.powerZones || getDefaultPowerZones(),
      paceZones: defaultProfile?.paceZones || [],
      ftp: defaultProfile?.ftp,
      lthr: defaultProfile?.lthr,
      maxHr: defaultProfile?.maxHr,
      thresholdPace: defaultProfile?.thresholdPace,
      targetPolicy: defaultProfile?.targetPolicy,
      loadPreference: defaultProfile?.loadPreference
    }
  })

  function getActivityZones(activity: any) {
    const settings = getSportSettingsForActivity(allSportSettings.value, activity?.type || '')
    if (!settings) return userZones.value

    return {
      ...settings,
      hrZones: settings.hrZones,
      powerZones: settings.powerZones,
      paceZones: settings.paceZones,
      ftp: settings.ftp,
      lthr: settings.lthr,
      maxHr: settings.maxHr,
      thresholdPace: settings.thresholdPace,
      targetPolicy: settings.targetPolicy,
      loadPreference: settings.loadPreference
    }
  }

  function hasActivityChartPreview(activity: any) {
    return hasStructuredWorkoutPreviewData(activity)
  }

  function collectStructuredMetricAvailability(activity: any) {
    const structuredWorkout = getStructuredWorkoutObject(activity)
    const steps = Array.isArray(structuredWorkout?.steps) ? structuredWorkout.steps : []

    const visit = (nodes: any[]): { hasHr: boolean; hasPower: boolean; hasPace: boolean } => {
      let hasHr = false
      let hasPower = false
      let hasPace = false

      nodes.forEach((step: any) => {
        if (step?.heartRate) hasHr = true
        if (step?.power) hasPower = true
        if (step?.pace) hasPace = true

        if (Array.isArray(step?.steps) && step.steps.length > 0) {
          const nested = visit(step.steps)
          hasHr = hasHr || nested.hasHr
          hasPower = hasPower || nested.hasPower
          hasPace = hasPace || nested.hasPace
        }
      })

      return { hasHr, hasPower, hasPace }
    }

    const availability = visit(steps)
    return {
      hasHr: availability.hasHr,
      hasPower: availability.hasPower,
      hasPace: availability.hasPace
    }
  }

  function getActivityChartPreference(activity: any): 'hr' | 'power' | 'pace' {
    return getWorkoutChartPreference(
      activity,
      getActivityZones(activity),
      collectStructuredMetricAvailability(activity)
    )
  }

  function getDefaultHrZones() {
    return [
      { name: 'Z1', min: 60, max: 120 },
      { name: 'Z2', min: 121, max: 145 },
      { name: 'Z3', min: 146, max: 160 },
      { name: 'Z4', min: 161, max: 175 },
      { name: 'Z5', min: 176, max: 220 }
    ]
  }

  function getDefaultPowerZones() {
    return [
      { name: 'Z1', min: 0, max: 137 },
      { name: 'Z2', min: 138, max: 187 },
      { name: 'Z3', min: 188, max: 225 },
      { name: 'Z4', min: 226, max: 262 },
      { name: 'Z5', min: 263, max: 999 }
    ]
  }

  // Calendar Logic
  const calendarWeeks = computed(() => {
    // Generate dates based on UTC to avoid browser timezone shifts
    // 1. Get start of month in UTC
    const year = currentDate.value.getUTCFullYear()
    const month = currentDate.value.getUTCMonth()
    const monthStart = new Date(Date.UTC(year, month, 1))

    // 2. Find start of week (Monday)
    // getUTCDay: 0=Sun, 1=Mon...
    const dayOfWeek = monthStart.getUTCDay()
    const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek // Adjust to Monday
    const start = new Date(monthStart)
    start.setUTCDate(monthStart.getUTCDate() + diffToMonday)

    // 3. Find end of month and end of week
    const monthEnd = new Date(Date.UTC(year, month + 1, 0))
    const endDayOfWeek = monthEnd.getUTCDay()
    const diffToSunday = endDayOfWeek === 0 ? 0 : 7 - endDayOfWeek
    const end = new Date(monthEnd)
    end.setUTCDate(monthEnd.getUTCDate() + diffToSunday)

    const weeks = []
    let currentWeek = []

    // Iterate day by day in UTC
    const dayIterator = new Date(start)
    while (dayIterator <= end) {
      // Create a stable copy for the cell
      const day = new Date(dayIterator)

      const dayStr = formatDateUTC(day, 'yyyy-MM-dd')
      const currentActivities = Array.isArray(activities.value) ? activities.value : []
      const dayActivities = currentActivities
        .filter((a) => isWithinDays(a, dayStr, dayStr))
        // A note over several days shows each day's own values
        .map((a) => (a.source === 'note' ? { ...a, ...dayValues(dayStr) } : a))

      // Sort activities by time within the day, newest first.
      dayActivities.sort((a, b) => getActivityTimestamp(b) - getActivityTimestamp(a))

      // Check if other month based on UTC month index
      // currentDate.value is already UTC midnight User Local Date
      const isOtherMonth = day.getUTCMonth() !== currentDate.value.getUTCMonth()

      currentWeek.push({
        date: day,
        activities: dayActivities,
        isOtherMonth
      })

      if (currentWeek.length === 7) {
        weeks.push(currentWeek)
        currentWeek = []
      }

      // Next day
      dayIterator.setUTCDate(dayIterator.getUTCDate() + 1)
    }

    return weeks
  })

  const calendarWeeksWithSummary = computed(() => {
    return calendarWeeks.value.map((week) => ({
      week,
      summary: getWeekSummary(week, activities.value)
    }))
  })

  const orderedCalendarWeeksWithSummary = computed(() => {
    if (calendarSettings.value.reverseWeekOrder) {
      return [...calendarWeeksWithSummary.value].reverse()
    }
    return calendarWeeksWithSummary.value
  })

  const mobileDayDateMap = computed(() => {
    const map = new Map<string, Date>()
    for (const week of calendarWeeks.value) {
      for (const day of week) {
        map.set(getDateKey(day.date), day.date)
      }
    }
    return map
  })

  const currentMonthLabel = computed(() =>
    formatLocalizedDate(currentDate.value, { month: 'long', year: 'numeric', timeZone: 'UTC' })
  )

  /** Leaves room on a phone for the arrows, Today and the view switch in one row. */
  const currentMonthShortLabel = computed(() =>
    formatLocalizedDate(currentDate.value, { month: 'short', year: 'numeric', timeZone: 'UTC' })
  )

  const isCurrentMonth = computed(() => isSameCalendarMonth(currentDate.value, localDay.value))
  const lastAutoScrolledMonthKey = ref<string | null>(null)

  // Navigation
  function nextMonth() {
    currentDate.value = shiftCalendarMonth(currentDate.value, 1)
  }

  function prevMonth() {
    currentDate.value = shiftCalendarMonth(currentDate.value, -1)
  }

  function goToToday() {
    currentDate.value = localDay.value
  }

  async function scrollMobileTodayIntoView() {
    if (import.meta.server || typeof window === 'undefined') return
    if (!window.matchMedia('(max-width: 1023px)').matches) return
    if (!isCurrentMonth.value || status.value !== 'success') return

    const monthKey = formatDateUTC(currentDate.value, 'yyyy-MM')
    if (lastAutoScrolledMonthKey.value === monthKey) return

    await nextTick()

    let anchor = document.getElementById('mobile-today-anchor')
    if (!anchor) {
      await new Promise((resolve) => window.setTimeout(resolve, 80))
      await nextTick()
      anchor = document.getElementById('mobile-today-anchor')
    }

    if (!anchor) return

    anchor.scrollIntoView({
      behavior: 'smooth',
      block: 'center'
    })
    lastAutoScrolledMonthKey.value = monthKey
  }

  watch(currentDate, () => {
    lastAutoScrolledMonthKey.value = null
  })

  watch(
    [status, orderedCalendarWeeksWithSummary, isCurrentMonth],
    () => {
      void scrollMobileTodayIntoView()
    },
    { immediate: true }
  )

  function isTodayDate(date: Date) {
    return date.getTime() === localDay.value.getTime()
  }

  // Helpers
  function getWeekNumber(date: Date) {
    return getCalendarWeekNumber(date)
  }

  function isPastWeek(week: { date: Date }[]) {
    return Boolean(week[6] && isPastDate(week[6].date))
  }

  /** Done against the plan, or the plan alone while nothing of the week is done yet. */
  function weekTotalText(
    done: number,
    target: number,
    isAhead: boolean,
    format: (value: number) => string
  ) {
    if (isAhead) return format(target)
    return target ? `${format(done)} / ${format(target)}` : format(done)
  }

  function isPastDate(date: Date) {
    return date.getTime() < localDay.value.getTime()
  }

  const calendarText = useCalendarActivity(timezone)

  function mobileFacts(activity: CalendarActivity) {
    return [
      calendarText.startText(activity),
      calendarText.durationText(activity),
      calendarText.distanceText(activity),
      calendarText.loadText(activity)
    ]
      .filter(Boolean)
      .join(' · ')
  }

  function isCurrentWeek(date: Date) {
    return isSameCalendarWeek(date, localDay.value)
  }

  function getFormStatusText(tsb: number | null, isDetrained: boolean): string {
    if (tsb === null) return ''
    if (isDetrained || tsb > 25) return t.value('page_form_no_fitness')
    if (tsb > 5) return t.value('page_form_peak')
    if (tsb > -10) return t.value('page_form_maintenance')
    if (tsb > -25) return t.value('page_form_building')
    if (tsb > -40) return t.value('page_form_caution')
    return t.value('page_form_overreaching')
  }

  function getFormStatusTooltip(tsb: number | null, isDetrained: boolean): string {
    if (tsb === null) return ''
    if (isDetrained || tsb > 25) return t.value('page_form_no_fitness_tooltip')
    if (tsb > 5) return t.value('page_form_peak_tooltip')
    if (tsb > -10) return t.value('page_form_maintenance_tooltip')
    if (tsb > -25) return t.value('page_form_building_tooltip')
    if (tsb > -40) return t.value('page_form_caution_tooltip')
    return t.value('page_form_overreaching_tooltip')
  }

  function formatDuration(seconds: number): string {
    if (!seconds) return `${formatNumber(0, 1)} h`
    const hours = seconds / 3600
    return `${formatNumber(hours, 1)} h`
  }

  // The week column is narrow: "109 km", not "108.78 km". Short weeks keep a decimal: "2.5 km".
  function formatWeekDistance(meters: number): string {
    const units = userStore.profile?.distanceUnits || 'Kilometers'
    const distance = convertDistance(meters, units)
    const value = formatNumber(distance, distance < 10 ? 1 : 0, { trimZeros: true })
    return `${value} ${getDistanceUnitLabel(units)}`
  }

  function formatDistance(meters: number): string {
    return formatDist(meters, userStore.profile?.distanceUnits || 'Kilometers')
  }

  function getDateKey(date: Date | string): string {
    return formatDateUTC(date, 'yyyy-MM-dd')
  }

  const draggedRecording = shallowRef<CalendarActivity | null>(null)

  function dropRecording(planned: CalendarActivity, activities: CalendarActivity[]) {
    const completed = draggedRecording.value
    draggedRecording.value = null
    if (!isMobileDraggableActivity(planned) || completed?.source !== 'completed') return
    if (activities.some((activity) => activity.id === completed.id)) {
      onLinkActivity({ planned, completed })
    }
  }

  function isMobileDraggableActivity(activity: CalendarActivity): boolean {
    return activity.source === 'planned' && activity.status !== 'completed_plan'
  }

  function onMobileActivityDragStart(event: TouchEvent, activity: CalendarActivity) {
    if (!isMobileDraggableActivity(activity) || !event.touches.length) return

    mobileDraggingActivity.value = {
      id: activity.id,
      source: activity.source,
      date: activity.date
    }
    mobileDragTargetDateKey.value = getDateKey(activity.date)
  }

  function onMobileActivityDragMove(event: TouchEvent) {
    if (!mobileDraggingActivity.value || !event.touches.length) return

    // Outside every day there is no target, so letting go there moves nothing.
    mobileDragTargetDateKey.value = getMobileDayKeyAt(event.touches[0])
  }

  function getMobileDayKeyAt(touch: Touch | undefined): string | null {
    if (!touch) return null
    const dayElement = document
      .elementFromPoint(touch.clientX, touch.clientY)
      ?.closest('[data-mobile-day-key]') as HTMLElement | null
    return dayElement?.dataset.mobileDayKey ?? null
  }

  async function onMobileActivityDragEnd(event: TouchEvent) {
    const drag = mobileDraggingActivity.value
    // The finger may have moved on after the last move event.
    const targetDateKey = getMobileDayKeyAt(event.changedTouches[0])

    mobileDraggingActivity.value = null
    mobileDragTargetDateKey.value = null

    if (!drag || !targetDateKey) return

    const sourceDateKey = getDateKey(drag.date)
    if (sourceDateKey === targetDateKey) return

    const targetDate = mobileDayDateMap.value.get(targetDateKey)
    if (!targetDate) return

    await onRescheduleActivity({
      activity: drag,
      date: targetDate
    })
  }

  function onMobileActivityDragCancel() {
    mobileDraggingActivity.value = null
    mobileDragTargetDateKey.value = null
  }

  // Only the activity clicked last may open, however long the earlier ones take to load.
  let latestQuickView = 0

  async function openActivity(activity: CalendarActivity) {
    if (activity.source === 'completed') {
      // Open quick view modal for completed workouts
      await openWorkoutModal(activity.id)
    } else if (activity.source === 'planned') {
      // Open planned workout modal
      await openPlannedWorkoutModal(activity.id)
    } else if (activity.source === 'event') {
      latestQuickView++
      await navigateTo('/events/' + activity.id)
    } else if (activity.source === 'note') {
      // Open note modal
      await openCalendarNoteModal(activity.id)
    } else if (
      activity.source === 'goal' ||
      activity.source === 'threshold' ||
      activity.source === 'pb'
    ) {
      latestQuickView++
      selectedMilestone.value = activity
      showMilestoneModal.value = true
    }
  }

  const showCalendarNoteModal = ref(false)
  const selectedCalendarNote = ref<any>(null)

  async function openCalendarNoteModal(noteId: string) {
    const request = ++latestQuickView
    try {
      const note = await $fetch<any, string & {}>(`/api/calendar/notes/${noteId}`)
      if (request !== latestQuickView) return
      selectedCalendarNote.value = note
      showCalendarNoteModal.value = true
    } catch (error) {
      if (request !== latestQuickView) return
      console.error('Error fetching calendar note:', error)
      toast.add({
        title: t.value('page_toast_note_failed'),
        description: t.value('page_toast_try_again'),
        color: 'error'
      })
    }
  }

  async function openPlannedWorkoutModal(plannedWorkoutId: string) {
    const request = ++latestQuickView
    try {
      const plannedWorkout = await $fetch<any, string & {}>(
        `/api/planned-workouts/${plannedWorkoutId}`
      )
      if (request !== latestQuickView) return
      selectedPlannedWorkout.value = plannedWorkout
      showPlannedWorkoutModal.value = true
    } catch (error) {
      if (request !== latestQuickView) return
      console.error('Error fetching planned workout:', error)
      toast.add({
        title: t.value('page_toast_planned_failed'),
        description: t.value('page_toast_try_again'),
        color: 'error'
      })
    }
  }

  let sentQuickViewRefreshes = 0
  let shownQuickViewRefresh = 0
  /** The open dialog holds its own copy, which has to follow changes made elsewhere. */
  async function refreshQuickView() {
    const sent = ++sentQuickViewRefreshes
    const views = [
      {
        open: showPlannedWorkoutModal,
        selected: selectedPlannedWorkout,
        url: (id: string) => `/api/planned-workouts/${id}`
      },
      {
        open: showWorkoutModal,
        selected: selectedWorkout,
        url: (id: string) => `/api/workouts/${id}?includeStreams=false`
      },
      {
        open: showCalendarNoteModal,
        selected: selectedCalendarNote,
        url: (id: string) => `/api/calendar/notes/${id}`
      }
    ]
    await Promise.all(
      views.map(async ({ open, selected, url }) => {
        const id = open.value ? selected.value?.id : null
        if (!id) return
        try {
          const fresh = await $fetch<any, string & {}>(url(id))
          // A slow answer can be older than what is already shown.
          if (sent < shownQuickViewRefresh || !open.value || selected.value?.id !== id) return
          shownQuickViewRefresh = sent
          selected.value = fresh
        } catch (error: any) {
          if (error?.statusCode !== 404 || selected.value?.id !== id) return
          open.value = false
          selected.value = null
        }
      })
    )
  }

  async function openWorkoutModal(workoutId: string) {
    const request = ++latestQuickView
    try {
      const workout = await $fetch<any, string & {}>(`/api/workouts/${workoutId}`, {
        query: { includeStreams: false }
      })
      if (request !== latestQuickView) return
      selectedWorkout.value = workout
      showWorkoutModal.value = true
    } catch (error) {
      if (request !== latestQuickView) return
      console.error('Error fetching workout:', error)
      toast.add({
        title: t.value('page_toast_workout_failed'),
        description: t.value('page_toast_try_again'),
        color: 'error'
      })
    }
  }

  // A slow action can finish after another workout was opened, which then stays open.
  function closePlannedWorkoutModal(plannedWorkoutId?: string) {
    if (plannedWorkoutId && selectedPlannedWorkout.value?.id !== plannedWorkoutId) return
    showPlannedWorkoutModal.value = false
    selectedPlannedWorkout.value = null
  }

  function handlePlannedWorkoutCompleted(plannedWorkoutId?: string) {
    closePlannedWorkoutModal(plannedWorkoutId)
    refresh() // Refresh the activities list
  }

  function handlePlannedWorkoutDeleted(plannedWorkoutId?: string) {
    closePlannedWorkoutModal(plannedWorkoutId)
    refresh() // Refresh the activities list
  }

  function handleWorkoutDeleted(workoutId: string) {
    if (selectedWorkout.value?.id === workoutId) {
      showWorkoutModal.value = false
      selectedWorkout.value = null
    }
    refresh() // Refresh the activities list
  }

  // The opened day is read from the month, so that it follows every change to it.

  const openedDayKey = ref('')
  const calendarDays = computed(() => calendarWeeks.value.flat())
  const openedDayIndex = computed(() =>
    calendarDays.value.findIndex((day) => getDateKey(day.date) === openedDayKey.value)
  )
  const openedDay = computed(() => calendarDays.value[openedDayIndex.value] || null)

  const monthKey = computed(() => calendarRange.value.startDate)
  watch(
    monthKey,
    () => {
      showWeekZoneModal.value = false
      showDayPanel.value = false
    },
    { flush: 'sync' }
  )
  const selectedWeekData = computed(() => {
    const week = calendarWeeks.value.find(
      (days) => days[0]?.date.getTime() === selectedWeekStart.value
    )
    return week ? buildWeekData(week) : null
  })
  const visibleRecordings = computed(() =>
    [
      ...(showDayPanel.value ? (openedDay.value?.activities ?? []) : []),
      ...(showWeekZoneModal.value ? (selectedWeekData.value?.activities ?? []) : [])
    ]
      .filter((a) => a.source === 'completed' && a.hasStreams)
      .map((a) => a.id as string)
  )
  const { streamsMap, streamsLoading, streamsError, retryStreams } = useCalendarRecordings(
    monthKey,
    visibleRecordings,
    calendarResponse
  )

  function openDay(date: Date) {
    openedDayKey.value = getDateKey(date)
    showDayPanel.value = true
  }

  function stepDay(direction: 1 | -1) {
    const day = calendarDays.value[openedDayIndex.value + direction]
    if (day) openedDayKey.value = getDateKey(day.date)
  }

  const showLogActivityModal = ref(false)
  const logActivityDay = ref<string | null>(null)

  /** Without a day the dialog starts with today. */
  function openLogActivity(date?: Date) {
    logActivityDay.value = date ? getDateKey(date) : null
    showLogActivityModal.value = true
  }

  /** The day that the library was opened from: its templates are for that day first. */
  const libraryDay = ref<Date | null>(null)
  watch([isWorkoutDrawerVisible, currentDate], ([visible], [_wasVisible, previousDate]) => {
    if (!visible || currentDate.value !== previousDate) libraryDay.value = null
  })

  function openLibraryFromDay() {
    libraryDay.value = openedDay.value?.date ?? null
    showDayPanel.value = false
    isWorkoutDrawerVisible.value = true
    isWorkoutDrawerOpen.value = true
  }

  function openWellnessModal(date: Date) {
    latestQuickView++
    selectedWellnessDate.value = date
    showWellnessModal.value = true
  }

  function openNutrition(date: Date) {
    if (!nutritionEnabled.value) return
    const dateStr = formatDateUTC(date, 'yyyy-MM-dd')
    navigateTo(`/nutrition/${dateStr}`)
  }

  function onMergeActivity({
    source,
    target
  }: {
    source: CalendarActivity
    target: CalendarActivity
  }) {
    // Only allow merging completed workouts for now
    if (source.source !== 'completed' || target.source !== 'completed') {
      return // Or show a toast saying can only merge completed workouts
    }

    mergeSource.value = source
    mergeTarget.value = target
    showMergeModal.value = true
  }

  function onLinkActivity({
    planned,
    completed
  }: {
    planned: CalendarActivity
    completed: CalendarActivity
  }) {
    linkPlanned.value = planned
    linkCompleted.value = completed
    showLinkModal.value = true
  }

  async function confirmLink() {
    if (!linkPlanned.value || !linkCompleted.value || isLinking.value) return

    isLinking.value = true
    try {
      await $fetch<any, string & {}>(`/api/workouts/${linkCompleted.value.id}/link`, {
        method: 'POST',
        timeout: 60_000,
        body: {
          plannedWorkoutId: linkPlanned.value.id,
          // The link may have changed since the workout was dropped here
          ...(linkCompleted.value.plannedWorkoutId
            ? { expectedPlannedWorkoutId: linkCompleted.value.plannedWorkoutId }
            : { expectUnlinked: true })
        }
      })

      // Refresh activities
      await refresh()

      showLinkModal.value = false
      linkPlanned.value = null
      linkCompleted.value = null

      const toast = useToast()
      toast.add({
        title: t.value('page_toast_linked_title'),
        description: t.value('page_toast_linked_description'),
        color: 'success'
      })
    } catch (error: any) {
      console.error('Link failed:', error)
      // The calendar is out of date, so the same drop would be refused again
      if (error?.statusCode === 409) {
        showLinkModal.value = false
        void refresh()
      }
      const toast = useToast()
      toast.add({
        title: t.value('page_toast_link_failed_title'),
        description: serverError(error) || t.value('page_toast_link_failed_description'),
        color: 'error'
      })
    } finally {
      isLinking.value = false
    }
  }

  async function confirmMerge() {
    if (!mergeSource.value || !mergeTarget.value || isMerging.value) return

    isMerging.value = true
    try {
      await $fetch<any, string & {}>('/api/workouts/merge', {
        method: 'POST',
        timeout: 60_000,
        body: {
          primaryWorkoutId: mergeTarget.value.id,
          secondaryWorkoutId: mergeSource.value.id
        }
      })

      // Refresh activities
      await refresh()

      showMergeModal.value = false
      mergeSource.value = null
      mergeTarget.value = null

      const toast = useToast()
      toast.add({
        title: t.value('page_toast_merged_title'),
        description: t.value('page_toast_merged_description'),
        color: 'success'
      })
    } catch (error: any) {
      console.error('Merge failed:', error)
      const toast = useToast()
      toast.add({
        title: t.value('page_toast_merge_failed_title'),
        description: serverError(error) || t.value('page_toast_merge_failed_description'),
        color: 'error'
      })
    } finally {
      isMerging.value = false
    }
  }

  const reschedulingIds = new Set<string>()

  async function onRescheduleActivity({
    activity,
    date
  }: {
    activity: { id: string; source: string; status?: string; date?: string | Date }
    date: Date
  }) {
    const toast = useToast()
    if (reschedulingIds.has(activity.id)) return
    reschedulingIds.add(activity.id)

    try {
      const response = await $fetch<any, string & {}>(`/api/planned-workouts/${activity.id}`, {
        method: 'PATCH',
        body: {
          date: formatDateUTC(date, 'yyyy-MM-dd'),
          sourceDate: activity.date ? formatDateUTC(activity.date, 'yyyy-MM-dd') : undefined
        }
      })
      const pendingKey = pendingSyncTextKey(response)

      // Refresh data
      await refresh()

      // A calendar note is stored as a planned workout, but is not called one
      const isNote = activity.status === 'note'
      toast.add({
        title: t.value(
          isNote ? 'page_toast_note_rescheduled_title' : 'page_toast_rescheduled_title'
        ),
        description: pendingKey
          ? tPlanned.value(pendingKey)
          : t.value(
              isNote
                ? 'page_toast_note_rescheduled_description'
                : 'page_toast_rescheduled_description',
              { date: formatDayMonth(date) }
            ),
        color: pendingKey ? 'warning' : 'success'
      })
    } catch (error: any) {
      console.error('Reschedule failed:', error)
      toast.add({
        title: t.value('page_toast_reschedule_failed_title'),
        description: serverError(error) || t.value('page_toast_reschedule_failed_description'),
        color: 'error'
      })
      // It is on another day by now, or the move was saved before the request failed. Without any
      // answer, the calendar is reloaded when the connection is back.
      if (error?.statusCode === 409 || error?.statusCode >= 500) await safeRefresh()
    } finally {
      reschedulingIds.delete(activity.id)
    }
  }

  const saveLibraryCopy = createWorkoutLibrarySaver()

  async function saveActivityToLibrary(activity: CalendarActivity) {
    if (savingToLibraryId.value) return
    const toast = useToast()
    savingToLibraryId.value = activity.id

    try {
      const copy =
        activity.source === 'planned'
          ? { plannedWorkoutId: activity.id, title: activity.title }
          : { workoutId: activity.id, title: activity.title }
      const response = await saveLibraryCopy(copy)

      if (response?.template) {
        const existingTemplates = workoutTemplates.value || []
        const alreadyExists = existingTemplates.some(
          (template: any) => template.id === response.template.id
        )

        if (!alreadyExists) {
          workoutTemplates.value = [response.template, ...existingTemplates]
        }
      }

      if (!isWorkoutDrawerVisible.value) {
        isWorkoutDrawerVisible.value = true
      }
      if (!isWorkoutDrawerOpen.value) {
        isWorkoutDrawerOpen.value = true
      }

      toast.add({
        title: t.value('page_toast_saved_title'),
        description:
          activity.source === 'planned'
            ? t.value('page_toast_saved_planned')
            : t.value('page_toast_saved_workout'),
        color: 'success'
      })
    } catch (error: any) {
      console.error('Save to library failed:', error)
      toast.add({
        title: t.value('page_toast_save_failed_title'),
        description: serverError(error) || t.value('page_toast_save_failed_description'),
        color: 'error'
      })
    } finally {
      savingToLibraryId.value = null
    }
  }

  async function savePlannedWorkoutToLibrary(plannedWorkout: any) {
    if (!plannedWorkout?.id) {
      return
    }

    await saveActivityToLibrary({
      ...plannedWorkout,
      source: 'planned'
    } as CalendarActivity)
  }

  /** The templates being scheduled, with their days: a double click must not add one twice. */
  const schedulingTemplates = ref(new Set<string>())
  const createWorkout = createRepeatable()
  watch(calendarResponse, (loaded) => createWorkout.forgetShown(loaded?.activities))
  const isSchedulingTemplate = computed(() => schedulingTemplates.value.size > 0)

  /** Tells whether the workout is on its day now. */
  async function onScheduleTemplate({ template, date }: { template: any; date: Date }) {
    const toast = useToast()
    const key = `${template.id}:${getDateKey(date)}`
    if (schedulingTemplates.value.has(key)) return false
    schedulingTemplates.value.add(key)

    try {
      await createWorkout(key, (creationId) =>
        $fetch<any, string & {}>('/api/planned-workouts', {
          method: 'POST',
          body: {
            creationId,
            date: formatDateUTC(date, 'yyyy-MM-dd'),
            title: template.title,
            description: template.description,
            type: template.type,
            category: template.category,
            durationSec: template.durationSec,
            tss: template.tss,
            workIntensity: template.workIntensity,
            structuredWorkout: template.structuredWorkout,
            libraryTemplateId: template.id
          }
        })
      )

      await refresh()

      if (workoutTemplates.value?.length) {
        workoutTemplates.value = workoutTemplates.value.map((item: any) =>
          item.id === template.id
            ? {
                ...item,
                usageCount: (item.usageCount || 0) + 1,
                lastUsedAt: new Date().toISOString()
              }
            : item
        )
      }

      toast.add({
        title: t.value('page_toast_scheduled_title'),
        description: t.value('page_toast_scheduled_description', {
          title: template.title,
          date: formatDayMonth(date)
        }),
        color: 'success'
      })
      return true
    } catch (error: any) {
      console.error('Schedule template failed:', error)
      toast.add({
        title: t.value('page_toast_schedule_failed_title'),
        description: serverError(error) || t.value('page_toast_schedule_failed_description'),
        color: 'error'
      })
      return false
    } finally {
      schedulingTemplates.value.delete(key)
    }
  }

  async function onQuickScheduleTemplate({ template, date }: { template: any; date: string }) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
    if (!match) return

    const [, year, month, day] = match
    await onScheduleTemplate({
      template,
      date: new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)))
    })
  }

  function toCalendarDate(date: Date) {
    return new CalendarDate(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate())
  }

  function getQuickScheduleStartDate() {
    if (libraryDay.value) return libraryDay.value
    const today = localDay.value
    return currentDate.value > today ? currentDate.value : today
  }

  function openTemplateCalendarPicker({ template }: { template: any }) {
    calendarPickerTemplate.value = template
    calendarPickerDate.value = toCalendarDate(getQuickScheduleStartDate())
    showTemplateCalendarPicker.value = true
  }

  async function confirmTemplateCalendarPicker() {
    if (!calendarPickerTemplate.value || !calendarPickerDate.value) {
      return
    }

    const selectedDate = (calendarPickerDate.value as any).toDate(getLocalTimeZone())

    // The picker may have been opened for another workout meanwhile
    const template = calendarPickerTemplate.value
    const isScheduled = await onScheduleTemplate({
      template,
      date: new Date(
        Date.UTC(selectedDate.getFullYear(), selectedDate.getMonth(), selectedDate.getDate())
      )
    })

    if (!isScheduled || calendarPickerTemplate.value !== template) return
    showTemplateCalendarPicker.value = false
    calendarPickerTemplate.value = null
  }

  function toggleWorkoutDrawerFromHeader() {
    if (isWorkoutDrawerVisible.value) {
      isWorkoutDrawerVisible.value = false
      return
    }

    isWorkoutDrawerVisible.value = true
    isWorkoutDrawerOpen.value = true
  }

  function toggleWorkoutDrawerCollapsed() {
    isWorkoutDrawerOpen.value = !isWorkoutDrawerOpen.value
  }

  const workoutDrawerScheduleTargets = computed(() => {
    const targets: Array<{ label: string; date: string }> = []
    const seenDates = new Set<string>()
    const startDate = getQuickScheduleStartDate()

    for (let index = 0; index < 7; index++) {
      const nextDate = new Date(startDate)
      nextDate.setUTCDate(startDate.getUTCDate() + index)
      const dateKey = formatDateUTC(nextDate, 'yyyy-MM-dd')

      if (seenDates.has(dateKey)) {
        continue
      }

      seenDates.add(dateKey)
      targets.push({
        label:
          index === 0
            ? t.value('page_add_to_date', { date: formatDayMonth(nextDate) })
            : formatLocalizedDate(nextDate, {
                weekday: 'short',
                month: 'short',
                day: 'numeric',
                timeZone: 'UTC'
              }),
        date: dateKey
      })
    }

    const plannedDate = selectedPlannedWorkout.value?.date
      ? new Date(selectedPlannedWorkout.value.date)
      : null

    if (plannedDate) {
      const plannedDay = formatDateUTC(plannedDate, 'yyyy-MM-dd')
      if (!seenDates.has(plannedDay)) {
        targets.unshift({
          label: t.value('page_add_to_workout_day', { date: formatDayMonth(plannedDate) }),
          date: plannedDay
        })
      }
    }

    return targets
  })

  // List View Helpers
  const tableSearch = ref('')
  const table = useTemplateRef('table')

  const availableColumns = computed(() => {
    const isTReady = typeof t.value === 'function'
    return [
      {
        accessorKey: 'type',
        header: isTReady ? t.value('controls_table_columns_type') : 'Type',
        id: 'type'
      },
      {
        accessorKey: 'date',
        header: isTReady ? t.value('controls_table_columns_date') : 'Date',
        id: 'date'
      },
      {
        accessorKey: 'chart',
        header: isTReady ? t.value('controls_table_columns_chart') : 'Structure',
        id: 'chart'
      },
      {
        accessorKey: 'title',
        header: isTReady ? t.value('controls_table_columns_title') : 'Name',
        id: 'title'
      },
      {
        accessorKey: 'duration',
        header: isTReady ? t.value('controls_table_columns_duration') : 'Duration',
        id: 'duration'
      },
      {
        accessorKey: 'distance',
        header: isTReady ? t.value('controls_table_columns_distance') : 'Distance',
        id: 'distance'
      },
      {
        accessorKey: 'averageHr',
        header: isTReady ? t.value('controls_table_columns_averageHr') : 'Avg HR',
        id: 'averageHr'
      },
      {
        accessorKey: 'intensity',
        header: isTReady ? t.value('controls_table_columns_intensity') : 'Intensity',
        id: 'intensity'
      },
      {
        accessorKey: 'tss',
        header: isTReady ? t.value('controls_table_columns_tss') : 'TSS',
        id: 'tss'
      },
      {
        accessorKey: 'trainingLoad',
        header: isTReady ? t.value('controls_table_columns_trainingLoad') : 'Training Load',
        id: 'trainingLoad'
      },
      {
        accessorKey: 'trimp',
        header: isTReady ? t.value('controls_table_columns_trimp') : 'TRIMP',
        id: 'trimp'
      },
      {
        accessorKey: 'rpe',
        header: isTReady ? t.value('controls_table_columns_rpe') : 'RPE',
        id: 'rpe'
      },
      {
        accessorKey: 'sessionRpe',
        header: isTReady ? t.value('controls_table_columns_sessionRpe') : 'Session RPE',
        id: 'sessionRpe'
      },
      {
        accessorKey: 'feel',
        header: isTReady ? t.value('controls_table_columns_feel') : 'Feel',
        id: 'feel'
      },
      {
        accessorKey: 'averageWatts',
        header: isTReady ? t.value('controls_table_columns_averageWatts') : 'Avg Power',
        id: 'averageWatts'
      },
      {
        accessorKey: 'normalizedPower',
        header: isTReady ? t.value('controls_table_columns_normalizedPower') : 'NP',
        id: 'normalizedPower'
      },
      {
        accessorKey: 'weightedAvgWatts',
        header: isTReady ? t.value('controls_table_columns_weightedAvgWatts') : 'Weighted Power',
        id: 'weightedAvgWatts'
      },
      {
        accessorKey: 'kilojoules',
        header: isTReady ? t.value('controls_table_columns_kilojoules') : 'kJ',
        id: 'kilojoules'
      },
      {
        accessorKey: 'calories',
        header: isTReady ? t.value('controls_table_columns_calories') : 'Calories',
        id: 'calories'
      },
      {
        accessorKey: 'elapsedTime',
        header: isTReady ? t.value('controls_table_columns_elapsedTime') : 'Elapsed Time',
        id: 'elapsedTime'
      },
      {
        accessorKey: 'deviceName',
        header: isTReady ? t.value('controls_table_columns_deviceName') : 'Device',
        id: 'deviceName'
      },
      {
        accessorKey: 'commute',
        header: isTReady ? t.value('controls_table_columns_commute') : 'Commute',
        id: 'commute'
      },
      {
        accessorKey: 'isPrivate',
        header: isTReady ? t.value('controls_table_columns_isPrivate') : 'Private',
        id: 'isPrivate'
      },
      {
        accessorKey: 'gearId',
        header: isTReady ? t.value('controls_table_columns_gearId') : 'Gear',
        id: 'gearId'
      },
      {
        accessorKey: 'source',
        header: isTReady ? t.value('controls_table_columns_source') : 'Source',
        id: 'source'
      },
      {
        accessorKey: 'status',
        header: isTReady ? t.value('controls_table_columns_status') : 'Status',
        id: 'status'
      }
    ]
  })

  // Use column visibility state that persists in localStorage
  // Default: hide some of the more advanced columns
  const columnVisibility = useStorage<Record<string, boolean>>(
    'activities-list-columns-visibility',
    {
      trainingLoad: false,
      trimp: false,
      sessionRpe: false,
      feel: false,
      normalizedPower: false,
      weightedAvgWatts: false,
      kilojoules: false,
      calories: false,
      elapsedTime: false,
      deviceName: false,
      commute: false,
      isPrivate: false,
      gearId: false
    }
  )

  const columnMenuItems = computed(() => {
    return availableColumns.value.map((column) => ({
      label: column.header as string,
      type: 'checkbox' as const,
      checked: columnVisibility.value[column.id] !== false,
      onUpdateChecked(checked: boolean) {
        columnVisibility.value = {
          ...columnVisibility.value,
          [column.id]: checked
        }
      },
      onSelect(e: Event) {
        e.preventDefault()
      }
    }))
  })

  const sortedActivities = computed(() => {
    const list = Array.isArray(activities.value) ? activities.value : []
    if (list.length === 0) return []

    // The response covers whole weeks, the list only the chosen month
    const month = formatDateUTC(currentDate.value, 'yyyy-MM')
    // Filter out wellness dummy entries from the list view
    let result = list.filter(
      (a) => a.type !== 'wellness' && isWithinDays(a, `${month}-01`, `${month}-31`)
    )

    result = [...result].sort((a, b) => getActivityTimestamp(b) - getActivityTimestamp(a))

    const q = searchKey(tableSearch.value.trim())
    if (q) {
      // The stored values and the labels that the list shows.
      result = result.filter((a) =>
        [a.title, a.type, activityTypeLabel(a.type), a.status, enumLabel(a.status)].some((text) =>
          searchKey(text).includes(q)
        )
      )
    }

    return result
  })

  function formatDayMonth(date: string | Date) {
    return formatLocalizedDate(date, { month: 'short', day: 'numeric', timeZone: 'UTC' })
  }

  function formatDurationCompact(seconds: number): string {
    const h = Math.floor(seconds / 3600)
    const m = Math.floor((seconds % 3600) / 60)

    if (h > 0) {
      return `${h}h ${m}m`
    }
    return `${m}m`
  }

  /** Entries that are no workout: a goal, a new threshold, a personal best or a note. */
  function dayBests(day: { activities: CalendarActivity[] }) {
    return day.activities.filter((activity) => activity.id && activity.source === 'pb')
  }

  /** Several personal bests of a day share one line, the other remarks have one each. */
  function dayMarkers(day: { activities: CalendarActivity[] }) {
    const isGrouped = dayBests(day).length > 1
    return day.activities.filter(
      (activity) => activity.id && markerIcon(activity) && !(isGrouped && activity.source === 'pb')
    )
  }

  function markerIcon(activity: { source?: string; type?: string | null }) {
    if (activity.source === 'goal' || activity.source === 'event') return 'i-ph-flag-bold'
    if (activity.source === 'threshold') return 'i-ph-trend-up-bold'
    if (activity.source === 'pb') return 'i-ph-trophy-bold'
    if (activity.source === 'note') return 'i-ph-file-text-bold'
    return undefined
  }

  function formatDurationDetailed(seconds: number): string {
    const h = Math.floor(seconds / 3600)
    const m = Math.floor((seconds % 3600) / 60)
    const s = seconds % 60
    return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
  }

  const selectedWeekStreams = computed(() =>
    (selectedWeekData.value?.workoutIds ?? [])
      .map((id: string) => streamsMap.value[id])
      .filter(Boolean)
  )

  function openWeekZoneDetail(week: any[]) {
    selectedWeekStart.value = week[0]?.date.getTime()
    showWeekZoneModal.value = true
  }

  function buildWeekData(week: any[]) {
    const summary = getWeekSummary(week, activities.value)
    const completedActivities: CalendarActivity[] = []
    const allPlannedActivities: CalendarActivity[] = []

    // A linked session is listed only as its activity, but its plan still counts.
    const linkedPlans = getLinkedPlans(week, activities.value)

    week.forEach((day) => {
      day.activities.forEach((activity: CalendarActivity) => {
        if (activity.source === 'completed') {
          completedActivities.push(activity)
        } else if (activity.source === 'planned' && !linkedPlans.has(activity.id)) {
          allPlannedActivities.push(activity)
        }
      })
    })

    const isDetrained = isOutOfTraining(summary.ctl ?? 0, summary.atl ?? 0)

    return {
      weekNumber: week[0] ? getWeekNumber(week[0].date) : 0,
      completedWorkouts: completedActivities.length + summary.markedDone.length,
      markedDone: summary.markedDone,
      totalDuration: summary.duration,
      totalDistance: summary.distance,
      totalTSS: summary.tss,
      plannedDuration: summary.targetDuration,
      plannedDistance: summary.targetDistance,
      plannedTss: summary.targetTss,
      fitness: summary.ctl,
      form: summary.tsb,
      formStatus: getFormStatusText(summary.tsb, isDetrained),
      formHint: getFormStatusTooltip(summary.tsb, isDetrained),
      workoutIds: completedActivities.map((a) => a.id),
      activities: [...completedActivities, ...summary.markedDone],
      plannedActivities: [...allPlannedActivities, ...linkedPlans.values()]
    }
  }

  function handleRefresh() {
    refresh()
    integrationStore.syncAllData()
  }

  function onWorkoutsMatched() {
    showMatcherModal.value = false
    refresh()
  }

  const unlinkedCompletedWorkouts = computed(() => {
    const list = Array.isArray(activities.value) ? activities.value : []
    return list.filter((a) => a.source === 'completed' && !a.plannedWorkoutId)
  })

  const unlinkedPlannedWorkouts = computed(() => {
    const list = Array.isArray(activities.value) ? activities.value : []
    const today = getDateKey(localDay.value)
    return list.filter(
      (a) =>
        a.source === 'planned' &&
        !['completed_plan', 'note'].includes(a.status) &&
        getCalendarActivityDateKey(a, timezone.value) <= today
    )
  })
</script>

<style scoped>
  /* Custom scrollbar for horizontal scrolling on mobile */
  .overflow-x-auto {
    scrollbar-width: thin;
    scrollbar-color: var(--ui-border-accented) transparent;
  }

  .overflow-x-auto::-webkit-scrollbar {
    height: 4px;
  }

  .overflow-x-auto::-webkit-scrollbar-track {
    background: transparent;
  }

  .overflow-x-auto::-webkit-scrollbar-thumb {
    background-color: var(--ui-border-accented);
    border-radius: 20px;
  }

  /* Success Shimmer for active week */
  .active-week-indicator {
    background: linear-gradient(
      90deg,
      transparent,
      color-mix(in oklab, var(--ui-primary) 5%, transparent),
      transparent
    );
    background-size: 200% 100%;
    animation: shimmer 3s infinite;
  }

  @keyframes shimmer {
    0% {
      background-position: 200% 0;
    }
    100% {
      background-position: -200% 0;
    }
  }
</style>
