<template>
  <UDashboardPanel id="activities" :ui="{ body: 'pb-4 sm:pb-6' }">
    <template #header>
      <UDashboardNavbar :title="t('meta_title')">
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
              class="font-semibold text-xs"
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
              class="font-semibold text-xs"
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
              to="/chat"
              icon="i-ph-chat-circle-dots-bold"
              color="primary"
              variant="solid"
              size="sm"
              class="font-semibold text-xs"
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
          <Title>{{ t('meta_title') }}</Title>
          <Meta name="description" :content="t('meta_description')" />
        </Head>

        <!-- Secondary Controls -->
        <div
          class="flex flex-col md:flex-row md:items-center justify-between gap-2 px-4 py-2 md:gap-4 md:py-3 border-b border-default"
        >
          <div class="flex min-w-0 items-center gap-4 flex-wrap">
            <UiGarminCredit class="mt-0!" />
            <!-- Legend (Calendar Only) -->
            <div
              v-if="viewMode === 'calendar'"
              class="hidden lg:flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-medium text-muted"
            >
              <div class="flex items-center gap-1.5">
                <div class="w-2 h-2 rounded-full bg-success" />
                <span>{{ tl('completed') }}</span>
              </div>
              <div class="flex items-center gap-1.5">
                <div class="w-2 h-2 rounded-full bg-info" />
                <span>{{ tl('plan') }}</span>
              </div>
              <div class="flex items-center gap-1.5">
                <div class="w-2 h-2 rounded-full bg-warning" />
                <span>{{ tl('proposed') }}</span>
              </div>
              <div class="flex items-center gap-1.5">
                <div class="w-2 h-2 rounded-full bg-error" />
                <span>{{ tl('missed') }}</span>
              </div>
              <div
                v-if="nutritionEnabled"
                class="flex items-center gap-3 border-l border-accented pl-4 ml-1"
              >
                <div class="flex items-center gap-1">
                  <div
                    class="w-1.5 h-1.5 rounded-full bg-data-blue"
                    :title="t('page_fuel_state_eco')"
                  />
                  <div
                    class="w-1.5 h-1.5 rounded-full bg-data-orange"
                    :title="t('page_fuel_state_steady')"
                  />
                  <div
                    class="w-1.5 h-1.5 rounded-full bg-data-red"
                    :title="t('page_fuel_state_performance')"
                  />
                </div>
                <span>{{ tl('fuel_states') }}</span>
              </div>
            </div>
          </div>

          <!-- List View Controls -->
          <div
            class="flex flex-wrap items-center gap-2 justify-between sm:gap-3 md:justify-end lg:shrink-0"
          >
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
                class="font-semibold text-xs"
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
                class="size-11 min-h-11 min-w-11 justify-center rounded-lg"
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
                class="size-11 min-h-11 min-w-11 justify-center rounded-lg"
                :aria-label="t('controls_view_list')"
                @click="
                  () => {
                    viewMode = 'list'
                  }
                "
              />
            </div>

            <!-- Month Navigation -->
            <div class="flex items-center gap-1 max-sm:order-first max-sm:-ml-3">
              <UButton
                v-if="!isCurrentMonth"
                :label="t('controls_today')"
                size="sm"
                variant="ghost"
                color="neutral"
                class="font-semibold text-xs hidden sm:flex"
                @click="
                  () => {
                    void goToToday()
                  }
                "
              />
              <UButton
                icon="i-ph-caret-left-bold"
                variant="ghost"
                size="sm"
                class="size-11 min-h-11 min-w-11 justify-center rounded-lg"
                :aria-label="t('controls_previous_month')"
                @click="
                  () => {
                    void prevMonth()
                  }
                "
              />
              <span
                class="px-3 text-xs font-semibold min-w-[80px] sm:min-w-[120px] text-center whitespace-nowrap"
              >
                {{ currentMonthLabel }}
              </span>
              <UButton
                icon="i-ph-caret-right-bold"
                variant="ghost"
                size="sm"
                class="size-11 min-h-11 min-w-11 justify-center rounded-lg"
                :aria-label="t('controls_next_month')"
                @click="
                  () => {
                    void nextMonth()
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
              class="overflow-x-hidden overflow-y-auto h-full relative lg:overflow-x-auto"
            >
              <!-- Loading Overlay -->
              <div
                v-if="status === 'pending'"
                class="absolute inset-0 z-50 flex items-center justify-center bg-default backdrop-blur-[1px]"
              >
                <div class="flex flex-col items-center gap-2">
                  <UIcon name="i-ph-circle-notch-bold" class="w-8 h-8 animate-spin text-primary" />
                  <span class="text-xs font-medium text-muted">{{ t('header_refresh') }}...</span>
                </div>
              </div>

              <!-- Desktop Grid View (hidden on mobile) -->
              <div
                class="hidden lg:grid grid-cols-[124px_repeat(7,minmax(130px,1fr))] gap-px bg-accented border border-default rounded-lg overflow-hidden min-w-[1000px]"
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
                  <!-- Week Summary Cell -->
                  <div
                    v-press
                    class="bg-default p-2 flex flex-col justify-between border-r border-default cursor-pointer hover:bg-muted transition-colors"
                    @click="
                      () => {
                        void openWeekZoneDetail(week)
                      }
                    "
                  >
                    <div
                      class="text-xs font-semibold"
                      :class="
                        week[0] && isCurrentWeek(week[0].date) ? 'text-success' : 'text-muted'
                      "
                    >
                      W{{ week[0] ? getWeekNumber(week[0].date) : '' }}
                    </div>
                    <div class="mt-2 text-2xs space-y-0.5">
                      <!-- Header -->
                      <div
                        class="grid grid-cols-[auto_1fr_1fr] gap-x-2 font-semibold text-muted text-right mb-1"
                      >
                        <span />
                        <span>{{ t('page_summary_plan') }}</span>
                        <span>{{ t('page_summary_actual') }}</span>
                      </div>

                      <!-- Time -->
                      <div
                        class="grid grid-cols-[auto_1fr_1fr] gap-x-2 items-center whitespace-nowrap"
                      >
                        <span class="text-muted">{{ t('page_summary_time') }}</span>
                        <span class="font-semibold text-muted text-right">{{
                          formatDuration(summary.duration + summary.plannedDuration)
                        }}</span>
                        <span class="font-semibold text-right">{{
                          formatDuration(summary.duration)
                        }}</span>
                      </div>

                      <!-- Distance -->
                      <div
                        class="grid grid-cols-[auto_1fr_1fr] gap-x-2 items-center whitespace-nowrap"
                      >
                        <span class="text-muted">{{ distanceUnit }}</span>
                        <span class="font-semibold text-muted text-right">{{
                          formatWeekDistance(summary.distance + summary.plannedDistance).split(
                            ' '
                          )[0]
                        }}</span>
                        <span class="font-semibold text-right">{{
                          formatWeekDistance(summary.distance).split(' ')[0]
                        }}</span>
                      </div>

                      <!-- TSS -->
                      <div
                        class="grid grid-cols-[auto_1fr_1fr] gap-x-2 items-center whitespace-nowrap"
                      >
                        <span class="text-muted">TSS</span>
                        <span class="font-semibold text-muted text-right">{{
                          Math.round(summary.tss + summary.plannedTss)
                        }}</span>
                        <span class="font-semibold text-right">{{ Math.round(summary.tss) }}</span>
                      </div>

                      <!-- Training Stress Trends -->
                      <div v-if="summary.ctl !== null" class="pt-1 mt-1 border-t border-default">
                        <div class="flex items-center justify-between text-2xs">
                          <span class="text-muted">{{ t('page_summary_fitness') }}</span>
                          <span class="font-semibold text-info">{{
                            Math.round(summary.ctl!)
                          }}</span>
                        </div>
                        <div class="flex items-center justify-between text-2xs">
                          <span class="text-muted">{{ t('page_summary_form') }}</span>
                          <UTooltip :text="getFormStatusTooltip(summary.tsb)">
                            <span class="font-semibold" :class="getTSBColor(summary.tsb!)">
                              {{ Math.round(summary.tsb!) }}
                            </span>
                          </UTooltip>
                        </div>
                        <div
                          class="text-2xs text-center mt-0.5 font-medium capitalize"
                          :class="getTSBColor(summary.tsb!)"
                        >
                          {{ getFormStatusText(summary.tsb) }}
                        </div>
                      </div>
                    </div>
                  </div>

                  <!-- Day Cells -->
                  <CalendarDayCell
                    v-for="day in week"
                    :key="day.date.toISOString()"
                    :date="day.date"
                    :activities="day.activities"
                    :is-other-month="day.isOtherMonth"
                    :is-today="isTodayDate(day.date)"
                    :streams="streamsMap"
                    :user-zones="userZones"
                    :all-sport-settings="allSportSettings"
                    :settings="calendarSettings"
                    :saving-activity-id="savingToLibraryId"
                    @activity-click="openActivity"
                    @wellness-click="openWellnessModal"
                    @nutrition-click="openNutrition"
                    @merge-activity="onMergeActivity"
                    @link-activity="onLinkActivity"
                    @reschedule-activity="onRescheduleActivity"
                    @schedule-template="onScheduleTemplate"
                    @save-to-library="saveActivityToLibrary"
                  />

                  <!-- Metabolic Horizon Wave -->
                  <div
                    v-if="calendarSettings.showMetabolicWave"
                    class="col-span-8 bg-muted border-t border-default"
                  >
                    <CalendarMetabolicWave
                      :week="week"
                      :week-index="weekIdx"
                      :points="metabolicWavePoints"
                      :loading="metabolicWaveStatus === 'pending'"
                    />
                  </div>

                  <!-- Week Spacer -->
                  <div v-if="calendarSettings.showWeekSeparator" class="col-span-8 h-2 bg-muted" />
                </template>
              </div>

              <!-- Mobile List View for Calendar (simplified) -->
              <div class="lg:hidden space-y-4">
                <div
                  v-for="(week, weekIdx) in orderedCalendarWeeks"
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
                      <span>{{
                        formatDuration(
                          getWeekSummary(week).duration || getWeekSummary(week).plannedDuration
                        )
                      }}</span>
                      <span>{{ formatWeekDistance(getWeekSummary(week).distance) }}</span>
                      <span class="font-semibold text-highlighted"
                        >{{
                          Math.round(getWeekSummary(week).tss || getWeekSummary(week).plannedTss)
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
                      <div class="w-12 text-center shrink-0 pt-1">
                        <div class="text-xs text-muted">
                          {{ formatLocalizedDate(day.date, { weekday: 'short', timeZone: 'UTC' }) }}
                        </div>
                        <div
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
                        </div>
                      </div>

                      <div class="min-w-0 flex-1 space-y-1.5 pb-3">
                        <!-- Actual activities -->
                        <div
                          v-for="activity in day.activities.filter(
                            (a) => a.id && a.type !== 'wellness' && !markerIcon(a)
                          )"
                          :key="activity.id"
                          data-mouse-shortcut
                          class="flex min-h-14 items-center justify-between gap-2 rounded-xl border border-default bg-default py-2 pl-3 pr-1"
                          :class="{
                            'opacity-50': mobileDraggingActivity?.id === activity.id
                          }"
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
                              :planned="activity.source === 'planned'"
                            />
                            <div class="min-w-0 flex-1">
                              <div class="line-clamp-2 text-sm font-medium text-highlighted">
                                {{ activity.title }}
                              </div>

                              <div>
                                <div class="flex flex-wrap items-center gap-1 text-xs text-muted">
                                  <template
                                    v-for="(item, i) in [
                                      getStressScore(activity) || activity.plannedTss
                                        ? {
                                            label:
                                              formatStressScore(activity) ??
                                              `${Math.round(activity.plannedTss)} TSS`
                                          }
                                        : null,
                                      activity.duration || activity.plannedDuration
                                        ? {
                                            label: formatDurationCompact(
                                              activity.duration || activity.plannedDuration || 0
                                            )
                                          }
                                        : null,
                                      activity.distance || activity.plannedDistance
                                        ? {
                                            label: formatDistance(
                                              activity.distance || activity.plannedDistance || 0
                                            )
                                          }
                                        : null
                                    ].filter(Boolean) as { label: string; class?: string }[]"
                                    :key="i"
                                  >
                                    <span v-if="i > 0">·</span>
                                    <span v-if="item" :class="item.class">{{ item.label }}</span>
                                  </template>
                                </div>
                              </div>
                            </div>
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
                              @click.stop.prevent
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
                          v-if="day.activities.some((a) => a.wellness || a.nutrition)"
                          class="flex gap-4 px-1 text-xs text-muted"
                        >
                          <button
                            v-if="day.activities.find((a) => a.wellness)?.wellness?.recoveryScore"
                            type="button"
                            class="min-h-8 tabular-nums"
                            @click="
                              () => {
                                void openWellnessModal(day.date)
                              }
                            "
                          >
                            {{
                              t('page_day_recovery', {
                                value: day.activities.find((a) => a.wellness)?.wellness
                                  ?.recoveryScore
                              })
                            }}
                          </button>
                          <button
                            v-if="
                              nutritionEnabled &&
                              day.activities.find((a) => a.nutrition)?.nutrition?.calories
                            "
                            type="button"
                            class="min-h-8 tabular-nums"
                            @click="
                              () => {
                                void openNutrition(day.date)
                              }
                            "
                          >
                            {{
                              Math.round(
                                day.activities.find((a) => a.nutrition)?.nutrition?.calories || 0
                              )
                            }}
                            kcal
                          </button>
                        </div>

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
                :empty="t('page_empty_month')"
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
                    {{ (row.original.intensity * 100).toFixed(0) }}%
                  </span>
                  <span v-else class="text-muted">-</span>
                </template>

                <template #tss-cell="{ row }">
                  <span v-if="getStressScore(row.original) || row.original.plannedTss">
                    {{ Math.round(getStressScore(row.original) || row.original.plannedTss || 0) }}
                  </span>
                  <span v-else class="text-muted">-</span>
                </template>

                <template #rpe-cell="{ row }">
                  <span v-if="row.original.rpe"> {{ row.original.rpe }}/10 </span>
                  <span v-else class="text-muted">-</span>
                </template>

                <template #trainingLoad-cell="{ row }">
                  <span v-if="row.original.trainingLoad">
                    {{ Math.round(row.original.trainingLoad) }}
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
                    {{ Math.round(row.original.averageWatts) }}W
                  </span>
                  <span v-else class="text-muted">-</span>
                </template>

                <template #normalizedPower-cell="{ row }">
                  <span v-if="row.original.normalizedPower" class="font-medium">
                    {{ Math.round(row.original.normalizedPower) }}W
                  </span>
                  <span v-else class="text-muted">-</span>
                </template>

                <template #weightedAvgWatts-cell="{ row }">
                  <span v-if="row.original.weightedAvgWatts" class="font-medium">
                    {{ Math.round(row.original.weightedAvgWatts) }}W
                  </span>
                  <span v-else class="text-muted">-</span>
                </template>

                <template #kilojoules-cell="{ row }">
                  <span v-if="row.original.kilojoules">
                    {{ Math.round(row.original.kilojoules) }} kJ
                  </span>
                  <span v-else class="text-muted">-</span>
                </template>

                <template #calories-cell="{ row }">
                  <span v-if="row.original.calories">
                    {{ Math.round(row.original.calories) }} kcal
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
                        : t('page_source_planned')
                    }}
                  </UBadge>
                </template>

                <template #status-cell="{ row }">
                  <UBadge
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
                    {{ row.original.status }}
                  </UBadge>
                </template>
              </UTable>
            </div>
          </ClientOnly>
        </div>
      </div>
    </template>
  </UDashboardPanel>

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

  <DeduplicateModal v-model:open="showDeduplicateModal" @updated="() => refresh()" />

  <BulkDeleteModal v-model="showBulkDeleteModal" @deleted="refresh" />

  <WellnessModal
    v-if="showWellnessModal"
    v-model:open="showWellnessModal"
    :date="selectedWellnessDate"
  />

  <WeeklyZoneDetailModal
    v-model="showWeekZoneModal"
    :week-data="selectedWeekData"
    :user-zones="userZones"
    :all-sport-settings="allSportSettings"
    :streams="selectedWeekStreams"
    :ftp="userStore.currentFtp"
  />

  <CalendarNoteModal v-model:open="showCalendarNoteModal" :note="selectedCalendarNote" />

  <UModal
    v-model:open="showMergeModal"
    :title="t('page_merge_title')"
    :description="t('page_merge_description')"
    :prevent-close="isMerging"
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
  </UModal>

  <UModal
    v-model:open="showLinkModal"
    :title="t('page_link_title')"
    :description="t('page_link_description')"
    :prevent-close="isLinking"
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
  </UModal>

  <UModal
    v-if="showMatcherModal"
    v-model:open="showMatcherModal"
    :title="t('page_matcher_title')"
    :description="t('page_matcher_description')"
    :ui="{ content: 'sm:max-w-4xl' }"
  >
    <template #body>
      <WorkoutMatcher
        :completed-workouts="unlinkedCompletedWorkouts"
        :planned-workouts="unlinkedPlannedWorkouts"
        @matched="onWorkoutsMatched"
        @cancel="showMatcherModal = false"
      />
    </template>
  </UModal>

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
  import { useEnumLabel } from '~/composables/useEnumLabel'
  import { useTranslate } from '@tolgee/vue'
  import { nextTick } from 'vue'
  import { useStorage } from '@vueuse/core'
  import { CalendarDate, getLocalTimeZone, type DateValue } from '@internationalized/date'
  import type { CalendarActivity } from '~/types/calendar'
  import { formatStressScore, getStressScore } from '~~/shared/training-load'
  import { getWeekSummary } from '~/composables/useWeekSummary'
  import WorkoutMatcher from '~/components/workouts/WorkoutMatcher.vue'
  import MiniWorkoutChart from '~/components/workouts/MiniWorkoutChart.vue'
  import DeduplicateModal from '~/components/activities/DeduplicateModal.vue'
  import BulkDeleteModal from '~/components/workouts/BulkDeleteModal.vue'
  import CalendarMetabolicWave from '~/components/activities/CalendarMetabolicWave.vue'
  import CalendarSettingsModal from '~/components/activities/CalendarSettingsModal.vue'
  import MilestoneModal from '~/components/activities/MilestoneModal.vue'
  import PlanArchitectWorkoutDrawer from '~/components/plans/PlanArchitectWorkoutDrawer.vue'
  import { getDefaultSportSettings, getSportSettingsForActivity } from '~/utils/sportSettings'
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
  import { formatDistance as formatDist } from '~/utils/metrics'

  const { activityTypeLabel } = useEnumLabel()
  const { serverError } = useServerMessage()

  const { t } = useTranslate('activities')
  const { milestoneTitle } = useMilestoneText()
  const { t: tl } = useTranslate('legend')
  const { distanceUnit } = useDistanceUnits()
  const { formatLocalizedDate } = useLocalizedDate()

  definePageMeta({
    middleware: 'auth',
    layout: 'default'
  })

  const integrationStore = useIntegrationStore()
  const comparisonStore = useWorkoutComparisonStore()
  const userStore = useUserStore()
  const route = useRoute()
  const router = useRouter()
  const toast = useToast()
  const nutritionEnabled = computed(
    () =>
      userStore.profile?.nutritionTrackingEnabled !== false &&
      userStore.user?.nutritionTrackingEnabled !== false
  )

  const defaultCalendarSettings = {
    showMetabolicWave: false,
    showFuelState: true,
    showWeekSeparator: true,
    reverseWeekOrder: false,
    alignActivitiesByTime: false,
    showWellness: true,
    showNutrition: true,
    showTrainingStress: false
  }

  const calendarSettings = computed(() => {
    return {
      ...defaultCalendarSettings,
      ...(userStore.user?.dashboardSettings?.activityCalendar || {})
    }
  })

  const showCalendarSettingsModal = ref(false)
  const { formatDate, formatDateUTC, formatDateTime, formatTime, getUserLocalDate, timezone } =
    useFormat()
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
  const selectedWeekData = ref<any>(null)
  const selectedWeekStreams = ref<any[]>([])
  const showMergeModal = ref(false)
  const mergeSource = ref<CalendarActivity | null>(null)
  const mergeTarget = ref<CalendarActivity | null>(null)
  const isMerging = ref(false)
  const showMatcherModal = ref(false)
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
    default: () => [] as any[],
    query: computed(() => ({
      scope: workoutLibrarySource.value
    }))
  }) as any

  const activityMenuItems = computed(() => {
    const isTReady = typeof t.value === 'function'
    const items = []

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

  function parseCalendarDate(dateParam: unknown) {
    if (typeof dateParam !== 'string') return null

    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateParam)
    if (!match) return null

    const [, year, month, day] = match
    const parsed = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)))
    return formatDateUTC(parsed, 'yyyy-MM-dd') === dateParam ? parsed : null
  }

  const currentDate = ref(parseCalendarDate(route.query.date) || getUserLocalDate())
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

  // API Fetch
  const {
    data: calendarResponse,
    status,
    refresh
  } = (useFetch as any)('/api/calendar', {
    query: calendarRange,
    watch: [currentDate]
  }) as any

  const activities = computed(() => {
    if (!calendarResponse.value) return []
    const { activities: rawActivities, nutritionByDate, wellnessByDate } = calendarResponse.value

    return (Array.isArray(rawActivities) ? rawActivities : []).map((a: any) => {
      const dateKey = getCalendarActivityDateKey(a, timezone.value)
      return {
        ...a,
        nutrition: nutritionByDate?.[dateKey] || null,
        wellness: wellnessByDate?.[dateKey] || null
      }
    })
  })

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
      if (!nutritionEnabled.value || !calendarSettings.value.showMetabolicWave) return null
      return requestFetch('/api/nutrition/metabolic-wave', {
        query: calendarRange.value
      })
    },
    { watch: [currentDate, nutritionEnabled, () => calendarSettings.value.showMetabolicWave] }
  )

  useActivityRealtime(async () => {
    await safeRefresh()
    if (nutritionEnabled.value && calendarSettings.value.showMetabolicWave) {
      try {
        await refreshMetabolicWave()
      } catch (error) {
        console.error('[activities] metabolic wave refresh failed', error)
      }
    }
  })

  const metabolicWavePoints = computed(() => metabolicWaveResponse.value?.points || [])

  // Bulk fetch streams for visible activities
  const streamsMap = ref<Record<string, any>>({})
  const streamsLoading = ref(false)
  let latestStreamsRequest = 0

  watch(
    activities,
    async (newActivities) => {
      if (import.meta.server) return

      const request = ++latestStreamsRequest
      streamsLoading.value = false

      if (!newActivities?.length) {
        streamsMap.value = {}
        return
      }

      // Only fetch streams for completed workouts that actually have streams
      const ids = newActivities
        .filter((a) => a.source === 'completed' && a.hasStreams)
        .map((a) => a.id)

      if (ids.length === 0) {
        streamsMap.value = {}
        return
      }

      streamsLoading.value = true
      try {
        const streams = (await ($fetch as any)('/api/workouts/streams', {
          method: 'POST',
          body: {
            workoutIds: ids,
            keys: ['hrZoneTimes', 'powerZoneTimes', 'heartrate', 'watts', 'time'],
            points: 150
          }
        })) as any[]
        if (request !== latestStreamsRequest) return

        // Create map
        const map: Record<string, any> = {}
        streams.forEach((s) => (map[s.workoutId] = s))
        streamsMap.value = map
      } catch (e) {
        console.error('Error fetching bulk streams:', e)
      } finally {
        if (request === latestStreamsRequest) streamsLoading.value = false
      }
    },
    { immediate: true }
  )

  // User Profile for Zones
  const { data: profile } = (useFetch as any)('/api/profile') as any

  const allSportSettings = computed(() => profile.value?.profile?.sportSettings || [])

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
      const dayActivities = currentActivities.filter((a) => {
        if (a.source === 'note') {
          const noteStart = formatDateUTC(a.date, 'yyyy-MM-dd')
          const noteEnd = a.displayEndDate
            ? formatDateUTC(a.displayEndDate, 'yyyy-MM-dd')
            : a.endDate
              ? formatDateUTC(a.endDate, 'yyyy-MM-dd')
              : null

          if (!noteEnd) return noteStart === dayStr
          return dayStr >= noteStart && dayStr <= noteEnd
        }

        const dateStr = getCalendarActivityDateKey(a, timezone.value)
        return dateStr === dayStr
      })

      // Sort activities by time within the day, newest first.
      dayActivities.sort((a, b) => {
        const getTimestamp = (activity: CalendarActivity) => {
          if (activity.source === 'planned' && typeof activity.startTime === 'string') {
            const baseDate = String(activity.date).split('T')[0]
            const plannedDate = new Date(`${baseDate}T${activity.startTime}`)
            if (!isNaN(plannedDate.getTime())) return plannedDate.getTime()
          }

          const date = new Date(activity.date)
          return isNaN(date.getTime()) ? 0 : date.getTime()
        }

        return getTimestamp(b) - getTimestamp(a)
      })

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
      summary: getWeekSummary(week)
    }))
  })

  const orderedCalendarWeeks = computed(() => {
    if (calendarSettings.value.reverseWeekOrder) {
      return [...calendarWeeks.value].reverse()
    }
    return calendarWeeks.value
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

  const isCurrentMonth = computed(() => isSameCalendarMonth(currentDate.value, getUserLocalDate()))
  const lastAutoScrolledMonthKey = ref<string | null>(null)

  // Navigation
  function nextMonth() {
    currentDate.value = shiftCalendarMonth(currentDate.value, 1)
  }

  function prevMonth() {
    currentDate.value = shiftCalendarMonth(currentDate.value, -1)
  }

  function goToToday() {
    currentDate.value = getUserLocalDate()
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

  watch(
    () => route.query.date,
    (dateParam) => {
      const parsed = parseCalendarDate(dateParam)
      if (!parsed) return

      if (formatDateUTC(parsed, 'yyyy-MM-dd') === formatDateUTC(currentDate.value, 'yyyy-MM-dd')) {
        return
      }

      currentDate.value = parsed
    }
  )

  watch(
    currentDate,
    (date) => {
      lastAutoScrolledMonthKey.value = null
      const dateKey = formatDateUTC(date, 'yyyy-MM-dd')
      if (route.query.date === dateKey) return

      router.replace({
        query: {
          ...route.query,
          date: dateKey
        }
      })
    },
    { immediate: true }
  )

  watch(
    [status, orderedCalendarWeeks, isCurrentMonth],
    () => {
      void scrollMobileTodayIntoView()
    },
    { immediate: true }
  )

  function isTodayDate(date: Date) {
    return formatDateUTC(date, 'yyyy-MM-dd') === formatDateUTC(getUserLocalDate(), 'yyyy-MM-dd')
  }

  // Helpers
  function getWeekNumber(date: Date) {
    return getCalendarWeekNumber(date)
  }

  function isCurrentWeek(date: Date) {
    return isSameCalendarWeek(date, getUserLocalDate())
  }

  function getTSBColor(tsb: number | null): string {
    if (tsb === null) return 'text-muted'
    if (tsb >= 5) return 'text-success'
    if (tsb >= -10) return 'text-warning'
    if (tsb >= -25) return 'text-info'
    return 'text-error'
  }

  function getFormStatusText(tsb: number | null): string {
    if (tsb === null) return ''
    if (tsb > 25) return t.value('page_form_no_fitness')
    if (tsb > 5) return t.value('page_form_peak')
    if (tsb > -10) return t.value('page_form_maintenance')
    if (tsb > -25) return t.value('page_form_building')
    if (tsb > -40) return t.value('page_form_caution')
    return t.value('page_form_overreaching')
  }

  function getFormStatusTooltip(tsb: number | null): string {
    if (tsb === null) return ''
    if (tsb > 25) return t.value('page_form_no_fitness_tooltip')
    if (tsb > 5) return t.value('page_form_peak_tooltip')
    if (tsb > -10) return t.value('page_form_maintenance_tooltip')
    if (tsb > -25) return t.value('page_form_building_tooltip')
    if (tsb > -40) return t.value('page_form_caution_tooltip')
    return t.value('page_form_overreaching_tooltip')
  }

  function formatDuration(seconds: number): string {
    if (!seconds) return '0.0h'
    const hours = seconds / 3600
    return `${hours.toFixed(1)}h`
  }

  // The week column is narrow: "109 km", not "108.78 km". Short weeks keep a decimal: "2.5 km".
  function formatWeekDistance(meters: number): string {
    const [value, unit] = formatDistance(meters).split(' ')
    const distance = Number(value)
    return `${distance < 10 ? Number(distance.toFixed(1)) : Math.round(distance)} ${unit}`
  }

  function formatDistance(meters: number): string {
    return formatDist(meters, userStore.profile?.distanceUnits || 'Kilometers')
  }

  function getDateKey(date: Date | string): string {
    return formatDateUTC(date, 'yyyy-MM-dd')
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

    const touch = event.touches[0]
    if (!touch) return

    const dayElement = document
      .elementFromPoint(touch.clientX, touch.clientY)
      ?.closest('[data-mobile-day-key]') as HTMLElement | null

    if (!dayElement?.dataset.mobileDayKey) return
    mobileDragTargetDateKey.value = dayElement.dataset.mobileDayKey
  }

  async function onMobileActivityDragEnd() {
    const drag = mobileDraggingActivity.value
    const targetDateKey = mobileDragTargetDateKey.value

    mobileDraggingActivity.value = null
    mobileDragTargetDateKey.value = null

    if (!drag || !targetDateKey) return

    const sourceDateKey = getDateKey(drag.date)
    if (sourceDateKey === targetDateKey) return

    const targetDate = mobileDayDateMap.value.get(targetDateKey)
    if (!targetDate) return

    await onRescheduleActivity({
      activity: { id: drag.id, source: drag.source },
      date: targetDate
    })
  }

  function onMobileActivityDragCancel() {
    mobileDraggingActivity.value = null
    mobileDragTargetDateKey.value = null
  }

  async function openActivity(activity: CalendarActivity) {
    if (activity.source === 'completed') {
      // Open quick view modal for completed workouts
      await openWorkoutModal(activity.id)
    } else if (activity.source === 'planned') {
      // Open planned workout modal
      await openPlannedWorkoutModal(activity.id)
    } else if (activity.source === 'note') {
      // Open note modal
      await openCalendarNoteModal(activity.id)
    } else if (
      activity.source === 'goal' ||
      activity.source === 'threshold' ||
      activity.source === 'pb'
    ) {
      selectedMilestone.value = activity
      showMilestoneModal.value = true
    }
  }

  const showCalendarNoteModal = ref(false)
  const selectedCalendarNote = ref<any>(null)

  async function openCalendarNoteModal(noteId: string) {
    try {
      const note = await $fetch<any, string & {}>(`/api/calendar/notes/${noteId}`)
      selectedCalendarNote.value = note
      showCalendarNoteModal.value = true
    } catch (error) {
      console.error('Error fetching calendar note:', error)
      toast.add({
        title: t.value('page_toast_note_failed'),
        description: t.value('page_toast_try_again'),
        color: 'error'
      })
    }
  }

  async function openPlannedWorkoutModal(plannedWorkoutId: string) {
    try {
      const plannedWorkout = await $fetch<any, string & {}>(
        `/api/planned-workouts/${plannedWorkoutId}`
      )
      selectedPlannedWorkout.value = plannedWorkout
      showPlannedWorkoutModal.value = true
    } catch (error) {
      console.error('Error fetching planned workout:', error)
      toast.add({
        title: t.value('page_toast_planned_failed'),
        description: t.value('page_toast_try_again'),
        color: 'error'
      })
    }
  }

  async function openWorkoutModal(workoutId: string) {
    try {
      const workout = await $fetch<any, string & {}>(`/api/workouts/${workoutId}`)
      selectedWorkout.value = workout
      showWorkoutModal.value = true
    } catch (error) {
      console.error('Error fetching workout:', error)
      toast.add({
        title: t.value('page_toast_workout_failed'),
        description: t.value('page_toast_try_again'),
        color: 'error'
      })
    }
  }

  function handlePlannedWorkoutCompleted() {
    showPlannedWorkoutModal.value = false
    selectedPlannedWorkout.value = null
    refresh() // Refresh the activities list
  }

  function handlePlannedWorkoutDeleted() {
    showPlannedWorkoutModal.value = false
    selectedPlannedWorkout.value = null
    refresh() // Refresh the activities list
  }

  function handleWorkoutDeleted() {
    showWorkoutModal.value = false
    selectedWorkout.value = null
    refresh() // Refresh the activities list
  }

  function openWellnessModal(date: Date) {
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
    if (!linkPlanned.value || !linkCompleted.value) return

    isLinking.value = true
    try {
      await $fetch<any, string & {}>(`/api/workouts/${linkCompleted.value.id}/link`, {
        method: 'POST',
        body: {
          plannedWorkoutId: linkPlanned.value.id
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
    if (!mergeSource.value || !mergeTarget.value) return

    isMerging.value = true
    try {
      await $fetch<any, string & {}>('/api/workouts/merge', {
        method: 'POST',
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

  async function onRescheduleActivity({
    activity,
    date
  }: {
    activity: { id: string; source: string }
    date: Date
  }) {
    const toast = useToast()

    try {
      await $fetch<any, string & {}>(`/api/planned-workouts/${activity.id}`, {
        method: 'PATCH',
        body: {
          date: formatDateUTC(date, 'yyyy-MM-dd')
        }
      })

      // Refresh data
      await refresh()

      toast.add({
        title: t.value('page_toast_rescheduled_title'),
        description: t.value('page_toast_rescheduled_description', { date: formatDayMonth(date) }),
        color: 'success'
      })
    } catch (error: any) {
      console.error('Reschedule failed:', error)
      toast.add({
        title: t.value('page_toast_reschedule_failed_title'),
        description: serverError(error) || t.value('page_toast_reschedule_failed_description'),
        color: 'error'
      })
    }
  }

  async function saveActivityToLibrary(activity: CalendarActivity) {
    const toast = useToast()
    savingToLibraryId.value = activity.id

    try {
      const response = await ($fetch as any)('/api/library/workouts/save', {
        method: 'POST',
        body:
          activity.source === 'planned'
            ? {
                plannedWorkoutId: activity.id,
                title: activity.title
              }
            : {
                workoutId: activity.id,
                title: activity.title
              }
      })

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

  async function onScheduleTemplate({ template, date }: { template: any; date: Date }) {
    const toast = useToast()

    try {
      await $fetch<any, string & {}>('/api/planned-workouts', {
        method: 'POST',
        body: {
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
    } catch (error: any) {
      console.error('Schedule template failed:', error)
      toast.add({
        title: t.value('page_toast_schedule_failed_title'),
        description: serverError(error) || t.value('page_toast_schedule_failed_description'),
        color: 'error'
      })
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
    const today = getUserLocalDate()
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

    await onScheduleTemplate({
      template: calendarPickerTemplate.value,
      date: new Date(
        Date.UTC(selectedDate.getFullYear(), selectedDate.getMonth(), selectedDate.getDate())
      )
    })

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

    // Filter out wellness dummy entries from the list view
    let result = list.filter((a) => a.type !== 'wellness')

    result = [...result].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())

    if (tableSearch.value) {
      const q = tableSearch.value.toLowerCase()
      result = result.filter(
        (a) =>
          (a.title || '').toLowerCase().includes(q) ||
          (a.type || '').toLowerCase().includes(q) ||
          (a.status || '').toLowerCase().includes(q)
      )
    }

    return result
  })

  function formatDayMonth(date: string | Date) {
    return formatLocalizedDate(date, { month: 'short', day: 'numeric', timeZone: 'UTC' })
  }

  function formatListDay(date: string | Date) {
    return formatLocalizedDate(date, {
      month: 'short',
      day: '2-digit',
      year: 'numeric',
      timeZone: 'UTC'
    })
  }

  function formatDateForList(dateStr: string) {
    return formatLocalizedDate(dateStr, {
      month: 'short',
      day: '2-digit',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone: timezone.value
    })
  }

  function formatActivityDateForList(activity: CalendarActivity) {
    if (activity.source === 'goal') return formatListDay(activity.date)
    if (activity.source === 'planned') {
      const dateLabel = formatListDay(activity.date)
      const timeLabel = activity.startTime ? formatTime(activity.startTime) : ''
      return timeLabel ? `${dateLabel} ${timeLabel}` : dateLabel
    }

    return formatDateForList(activity.date)
  }

  function formatDateSafe(dateStr: string) {
    return formatDateTime(dateStr, 'EEE dd MMM yyyy h:mm a')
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
    if (activity.source === 'goal') return 'i-ph-flag-bold'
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

  function getWeekWorkoutIds(week: any[]): string[] {
    const ids: string[] = []
    week.forEach((day) => {
      day.activities.forEach((activity: CalendarActivity) => {
        if (activity.source === 'completed') {
          ids.push(activity.id)
        }
      })
    })
    return ids
  }

  function getWeekStreams(week: any[]): any[] {
    const ids = getWeekWorkoutIds(week)
    return ids.map((id) => streamsMap.value[id]).filter(Boolean)
  }

  function openWeekZoneDetail(week: any[]) {
    const summary = getWeekSummary(week)
    const completedActivities: CalendarActivity[] = []
    const allPlannedActivities: CalendarActivity[] = []

    week.forEach((day) => {
      day.activities.forEach((activity: CalendarActivity) => {
        if (activity.source === 'completed') {
          completedActivities.push(activity)
        } else if (activity.source === 'planned') {
          allPlannedActivities.push(activity)
        }
      })
    })

    const weekStreams = getWeekStreams(week)

    selectedWeekData.value = {
      weekNumber: week[0] ? getWeekNumber(week[0].date) : 0,
      completedWorkouts: completedActivities.length,
      totalDuration: summary.duration,
      totalDistance: summary.distance,
      totalTSS: summary.tss,
      plannedDuration: summary.plannedDuration,
      plannedDistance: summary.plannedDistance,
      plannedTss: summary.plannedTss,
      workoutIds: completedActivities.map((a) => a.id),
      activities: completedActivities,
      plannedActivities: allPlannedActivities
    }
    selectedWeekStreams.value = weekStreams
    showWeekZoneModal.value = true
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
    return list.filter((a) => a.source === 'planned' && a.status === 'missed')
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
