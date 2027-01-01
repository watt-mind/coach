<template>
  <UCard
    v-if="isOnboarded"
    :ui="{
      root: 'rounded-xl'
    }"
    class="flex flex-col overflow-hidden"
  >
    <template #header>
      <div class="flex items-center justify-between gap-2">
        <NuxtLink to="/profile/athlete" class="group flex min-w-0 items-baseline gap-2">
          <h3 class="truncate text-base font-semibold text-highlighted group-hover:text-primary">
            {{ userStore.profile?.name || t('athlete_profile_header') }}
          </h3>
          <span
            v-if="profileCountry"
            class="shrink-0 text-base leading-none"
            :title="profileCountry.name"
            >{{ profileCountry.flag }}</span
          >
        </NuxtLink>
        <div class="-my-1 -mr-1.5 flex shrink-0 items-center">
          <UTooltip v-if="profileStatus.isStale" :text="profileStatus.label">
            <UIcon name="i-ph-warning-bold" class="mr-1 size-4 text-warning" />
          </UTooltip>
          <UTooltip :text="t('header_sync')">
            <UButton
              size="xs"
              color="neutral"
              variant="ghost"
              icon="i-ph-arrows-clockwise-bold"
              :aria-label="t('header_sync')"
              :loading="userStore?.generating"
              @click="userStore?.generateProfile"
            />
          </UTooltip>
          <UButton
            to="/profile/settings"
            icon="i-ph-pencil-simple-bold"
            color="neutral"
            variant="ghost"
            size="xs"
            class="rounded-full"
            :aria-label="t('athlete_profile_edit_settings')"
          />
          <UButton
            icon="i-ph-gear-six-bold"
            color="neutral"
            variant="ghost"
            size="xs"
            class="rounded-full"
            :aria-label="t('athlete_profile_open_settings')"
            @click="
              () => {
                showSettingsModal = true
              }
            "
          />
        </div>
      </div>
    </template>

    <!-- Loading skeleton -->
    <div v-if="userStore?.loading && !userStore?.profile" class="space-y-4 animate-pulse flex-grow">
      <div>
        <div class="h-4 bg-accented rounded w-32 mb-2" />
        <div class="text-xs text-muted">{{ t('athlete_profile_loading') }}</div>
      </div>
      <div class="pt-2 border-t space-y-2">
        <div class="flex justify-between">
          <div class="h-3 bg-accented rounded w-16" />
          <div class="h-3 bg-accented rounded w-20" />
        </div>
        <div class="flex justify-between">
          <div class="h-3 bg-accented rounded w-20" />
          <div class="h-3 bg-accented rounded w-16" />
        </div>
        <div class="flex justify-between">
          <div class="h-3 bg-accented rounded w-24" />
          <div class="h-3 bg-accented rounded w-16" />
        </div>
      </div>
    </div>

    <!-- Actual profile data -->
    <div v-else-if="userStore?.profile" class="flex-grow divide-y divide-default">
      <!-- Profile Info Card - Clickable -->
      <!-- The link covers the section instead of holding the edit links: a link in a link is
           taken apart by the browser. -->
      <div
        v-if="getVisibleMetrics('profileInfo').length"
        class="relative"
        :class="profileModuleClass"
      >
        <NuxtLink
          to="/profile/athlete"
          class="absolute inset-0"
          :aria-label="t('athlete_profile_header')"
        />
        <div class="space-y-2">
          <div
            v-for="metric in getVisibleMetrics('profileInfo')"
            :key="metric.key"
            class="flex min-h-5 items-center justify-between gap-3"
          >
            <div class="min-w-0 truncate text-sm text-muted">
              {{ metricConfigs[metric.key].label }}
            </div>
            <div class="whitespace-nowrap text-sm font-semibold tabular-nums text-highlighted">
              <template v-if="metric.key === 'maxHr'">
                <template v-if="userStore.currentMaxHr"
                  >{{ userStore.currentMaxHr }}
                  <span class="text-xs font-normal text-muted">bpm</span></template
                >
                <template v-else-if="userStore.profile.estimatedMaxHR"
                  >~{{ userStore.profile.estimatedMaxHR }}
                  <span class="text-xs font-normal text-muted">bpm</span></template
                >
                <UButton
                  v-else
                  :aria-label="$t({ key: 'a11y_edit', ns: 'common' })"
                  to="/profile/settings"
                  icon="i-ph-pencil-simple-bold"
                  color="neutral"
                  variant="outline"
                  size="xs"
                  class="relative z-10 -my-1"
                />
              </template>
              <template v-else-if="metric.key === 'restingHr'">
                <template v-if="userStore.profile.restingHr"
                  >{{ userStore.profile.restingHr }}
                  <span class="text-xs font-normal text-muted">bpm</span></template
                >
                <UButton
                  v-else
                  :aria-label="$t({ key: 'a11y_edit', ns: 'common' })"
                  to="/profile/settings"
                  icon="i-ph-pencil-simple-bold"
                  color="neutral"
                  variant="outline"
                  size="xs"
                  class="relative z-10 -my-1"
                />
              </template>
              <template v-else-if="metric.key === 'lthr'">
                <template v-if="userStore.currentLthr"
                  >{{ userStore.currentLthr }}
                  <span class="text-xs font-normal text-muted">bpm</span></template
                >
                <UButton
                  v-else
                  :aria-label="$t({ key: 'a11y_edit', ns: 'common' })"
                  to="/profile/settings"
                  icon="i-ph-pencil-simple-bold"
                  color="neutral"
                  variant="outline"
                  size="xs"
                  class="relative z-10 -my-1"
                />
              </template>
              <template v-else-if="metric.key === 'age'">
                {{ userStore.profile.age || '–' }}
                <span class="text-xs font-normal text-muted">{{
                  t('athlete_profile_years_short')
                }}</span>
              </template>
              <template v-else-if="metric.key === 'height'">
                <span class="font-semibold">{{
                  formatHeight(userStore.profile.height, userStore.profile.heightUnits)
                }}</span>
              </template>
            </div>
          </div>
        </div>
      </div>

      <!-- Training Load & Form Section -->
      <button
        :class="profileModuleClass"
        @click="
          () => {
            void $emit('open-training-load')
          }
        "
      >
        <div class="flex items-center justify-between mb-3">
          <p class="text-sm font-semibold text-highlighted">
            {{ t('athlete_profile_training_load_form') }}
          </p>
          <UIcon
            name="i-ph-caret-right-bold"
            class="size-4 text-dimmed group-hover:text-primary transition-colors"
          />
        </div>

        <div v-if="pmcLoading" class="space-y-2 animate-pulse">
          <div v-for="i in 3" :key="i" class="h-8 bg-accented rounded-lg" />
        </div>

        <div v-else-if="pmcData?.summary" class="space-y-2">
          <div
            v-for="metric in getVisibleMetrics('trainingLoad')"
            :key="metric.key"
            class="flex min-h-5 items-center justify-between gap-3"
          >
            <div class="min-w-0 truncate text-sm text-muted">
              {{ metricConfigs[metric.key].label }}
              <span class="text-2xs lowercase">({{ metricConfigs[metric.key].sublabel }})</span>
            </div>
            <div class="flex shrink-0 items-center gap-2">
              <div
                class="text-sm font-semibold tabular-nums"
                :class="
                  metric.key === 'tsb'
                    ? getTSBTextColor(pmcData.summary.currentTSB)
                    : 'text-highlighted'
                "
              >
                <template v-if="metric.key === 'ctl'">
                  {{ formatNumber(pmcData.summary.currentCTL ?? 0) }}
                </template>
                <template v-else-if="metric.key === 'atl'">
                  {{ formatNumber(pmcData.summary.currentATL ?? 0) }}
                </template>
                <template v-else-if="metric.key === 'tsb'">
                  {{ (pmcData.summary.currentTSB ?? 0) > 0 ? '+' : ''
                  }}{{ formatNumber(pmcData.summary.currentTSB ?? 0) }}
                </template>
              </div>
              <TrendIndicator
                v-if="pmcData.data"
                :current="
                  metric.key === 'ctl'
                    ? pmcData.summary.currentCTL
                    : metric.key === 'atl'
                      ? pmcData.summary.currentATL
                      : pmcData.summary.currentTSB
                "
                :previous="
                  pmcData.data
                    .slice(-8, -1)
                    .map((d: any) =>
                      metric.key === 'ctl' ? d.ctl : metric.key === 'atl' ? d.atl : d.tsb
                    )
                "
                :type="metric.key === 'atl' ? 'lower-is-better' : 'higher-is-better'"
                :absolute="metric.key === 'tsb'"
                compact
                icon-only
                show-value
              />
            </div>
          </div>
        </div>
        <div v-else class="text-xs text-muted text-center py-1">
          {{ t('athlete_profile_no_training_load') }}
        </div>
      </button>

      <!-- Performance Section - Clickable -->
      <div class="relative" :class="profileModuleClass">
        <div class="flex items-center justify-between mb-3">
          <NuxtLink
            to="/performance"
            class="text-sm font-semibold text-highlighted after:absolute after:inset-0"
          >
            {{ t('athlete_profile_core_performance') }}
          </NuxtLink>
          <UIcon
            name="i-ph-caret-right-bold"
            class="size-4 text-dimmed group-hover:text-primary transition-colors"
          />
        </div>
        <div class="space-y-2">
          <div
            v-for="metric in getVisibleMetrics('corePerformance')"
            :key="metric.key"
            class="flex min-h-5 items-center justify-between gap-3"
          >
            <div class="min-w-0 truncate text-sm text-muted">
              {{ metricConfigs[metric.key].label }}
            </div>
            <div class="flex items-center gap-2">
              <div class="whitespace-nowrap text-sm font-semibold tabular-nums text-highlighted">
                <template v-if="metric.key === 'ftp'">
                  <template v-if="userStore.defaultProfileFtp"
                    >{{ userStore.defaultProfileFtp
                    }}<span class="text-xs font-normal text-muted">W</span></template
                  >
                  <UButton
                    v-else
                    :aria-label="$t({ key: 'a11y_edit', ns: 'common' })"
                    to="/profile/settings"
                    icon="i-ph-pencil-simple-bold"
                    color="neutral"
                    variant="outline"
                    size="xs"
                    class="relative z-10 -my-1"
                  />
                </template>
                <template v-else-if="metric.key === 'rideFtp'">
                  <template v-if="userStore.rideFtp"
                    >{{ userStore.rideFtp
                    }}<span class="text-xs font-normal text-muted">W</span></template
                  >
                  <template v-else>–</template>
                </template>
                <template v-else-if="metric.key === 'runFtp'">
                  <template v-if="userStore.runFtp"
                    >{{ userStore.runFtp
                    }}<span class="text-xs font-normal text-muted">W</span></template
                  >
                  <template v-else>–</template>
                </template>
                <template v-else-if="metric.key === 'swimFtp'">
                  <template v-if="userStore.swimFtp"
                    >{{ userStore.swimFtp
                    }}<span class="text-xs font-normal text-muted">W</span></template
                  >
                  <template v-else>–</template>
                </template>
                <template v-else-if="metric.key === 'skiFtp'">
                  <template v-if="userStore.skiFtp"
                    >{{ userStore.skiFtp
                    }}<span class="text-xs font-normal text-muted">W</span></template
                  >
                  <template v-else>–</template>
                </template>
                <template v-else-if="metric.key === 'weight'">
                  <template v-if="userStore.displayWeight">
                    {{ formatNumber(userStore.displayWeight, 1) }}
                    <span class="text-xs font-normal text-muted">{{
                      userStore.weightUnitLabel
                    }}</span>
                  </template>
                  <UButton
                    v-else
                    :aria-label="$t({ key: 'a11y_edit', ns: 'common' })"
                    to="/profile/settings"
                    icon="i-ph-pencil-simple-bold"
                    color="neutral"
                    variant="outline"
                    size="xs"
                    class="relative z-10 -my-1"
                  />
                </template>
                <template v-else-if="metric.key === 'wKg'">
                  <template v-if="userStore.currentWkg">
                    {{ formatNumber(userStore.currentWkg, 2) }}
                  </template>
                  <UButton
                    v-else
                    :aria-label="$t({ key: 'a11y_edit', ns: 'common' })"
                    to="/profile/settings"
                    icon="i-ph-pencil-simple-bold"
                    color="neutral"
                    variant="outline"
                    size="xs"
                    class="relative z-10 -my-1"
                  />
                </template>
                <template v-else-if="metric.key === 'wPrime'">
                  {{
                    userStore.currentWPrime
                      ? formatNumber(userStore.currentWPrime / 1000, 1) + ' kJ'
                      : '–'
                  }}
                </template>
                <template v-else-if="metric.key === 'thresholdPace'">
                  {{
                    userStore.currentThresholdPace
                      ? formatPace(
                          1000 / userStore.currentThresholdPace,
                          userStore.profile.distanceUnits
                        )
                      : '–'
                  }}
                </template>
              </div>
              <TrendIndicator
                v-if="metric.key === 'ftp' && userStore.defaultProfileFtp && ftpHistory.length > 0"
                :current="userStore.defaultProfileFtp"
                :previous="ftpHistory.map((d: any) => d.ftp)"
                type="higher-is-better"
                compact
                icon-only
                show-value
              />
              <TrendIndicator
                v-else-if="
                  metric.key === 'weight' && userStore.displayWeight && weightHistory.length > 0
                "
                :current="userStore.displayWeight"
                :previous="
                  weightHistory.map((d: any) =>
                    userStore.profile?.weightUnits === 'Pounds' ? d.weight / LBS_TO_KG : d.weight
                  )
                "
                type="neutral"
                compact
                icon-only
                show-value
              />
              <TrendIndicator
                v-else-if="
                  metric.key === 'wKg' &&
                  userStore.defaultProfileFtp &&
                  userStore.profile.weight &&
                  wKgHistory.length > 0
                "
                :current="userStore.defaultProfileFtp / userStore.profile.weight"
                :previous="wKgHistory"
                type="higher-is-better"
                compact
                icon-only
                show-value
              />
            </div>
          </div>
        </div>
      </div>

      <!-- Wellness Section - Clickable -->
      <button
        v-if="hasWellnessSummary && getVisibleMetrics('wellness').length"
        :class="profileModuleClass"
        @click="
          () => {
            void $emit('open-wellness')
          }
        "
      >
        <div class="flex items-center justify-between mb-3">
          <div class="flex items-center gap-2">
            <p class="text-sm font-semibold text-highlighted">
              {{ t('athlete_profile_wellness') }}
            </p>
            <UiDataAttribution
              v-if="userStore.profile?.wellnessSource === 'garmin'"
              provider="garmin"
              mode="minimal"
            />
            <UTooltip v-if="wellnessStatus.isStale" :text="wellnessStatus.label">
              <UIcon name="i-ph-warning-bold" class="w-4 h-4 text-warning" />
            </UTooltip>
          </div>
          <UIcon
            name="i-ph-caret-right-bold"
            class="size-4 text-dimmed group-hover:text-primary transition-colors"
          />
        </div>

        <div class="space-y-2">
          <div
            v-for="metric in getVisibleMetrics('wellness')"
            :key="metric.key"
            class="flex min-h-5 items-center justify-between gap-3"
          >
            <div class="min-w-0 truncate text-sm text-muted">
              {{ metricConfigs[metric.key].label }}
            </div>
            <div class="flex items-center gap-2">
              <div class="whitespace-nowrap text-sm font-semibold tabular-nums text-highlighted">
                <template v-if="metric.key === 'sleep'">
                  <template v-if="userStore.profile.recentSleep">
                    {{ formatNumber(userStore.profile.recentSleep, 1) }}
                    <span class="text-xs font-normal text-muted">h</span>
                    <span
                      v-if="
                        userStore.profile.recentSleepDate &&
                        !isToday(userStore.profile.recentSleepDate)
                      "
                      class="text-2xs font-medium text-muted normal-case"
                    >
                      · {{ formatWellnessDate(userStore.profile.recentSleepDate) }}
                    </span>
                  </template>
                  <template v-else>–</template>
                </template>
                <template v-else-if="metric.key === 'hrv'">
                  <template v-if="userStore.profile.recentHRV">
                    {{ Math.round(userStore.profile.recentHRV) }}
                    <span class="text-xs font-normal text-muted">ms</span>
                  </template>
                  <template v-else>–</template>
                </template>
                <template v-else-if="metric.key === 'rhr'">
                  <template v-if="userStore.profile.restingHr">
                    {{ userStore.profile.restingHr }}
                    <span class="text-xs font-normal text-muted">bpm</span>
                  </template>
                  <template v-else>–</template>
                </template>
                <template v-else-if="metric.key === 'bodyFat'">
                  <template v-if="userStore.profile.recentBodyFat != null">
                    {{ formatNumber(userStore.profile.recentBodyFat, 1) }}
                    <span class="text-xs font-normal text-muted">%</span>
                  </template>
                  <template v-else>–</template>
                </template>
                <template v-else-if="metric.key === 'recovery'">
                  <template v-if="userStore.profile.recentRecoveryScore != null">
                    {{ userStore.profile.recentRecoveryScore }}
                    <span class="text-xs font-normal text-muted">%</span>
                  </template>
                  <template v-else>–</template>
                </template>
                <template v-else-if="metric.key === 'readiness'">
                  {{
                    userStore.profile.recentReadiness != null
                      ? formatReadiness(userStore.profile.recentReadiness, readinessOrigin)
                      : '–'
                  }}
                </template>
                <template v-else-if="metric.key === 'fatigue'">
                  {{ userStore.profile.recentFatigue || '–' }}
                </template>
                <template v-else-if="metric.key === 'stress'">
                  {{ normalizeStressScore(userStore.profile.recentStress) || '–' }}
                </template>
                <template v-else-if="metric.key === 'mood'">
                  {{ userStore.profile.recentMood || '–' }}
                </template>
                <template v-else-if="metric.key === 'spO2'">
                  <template v-if="userStore.profile.recentSpO2">
                    {{ userStore.profile.recentSpO2 }}
                    <span class="text-xs font-normal text-muted">%</span>
                  </template>
                  <template v-else>–</template>
                </template>
                <template v-else-if="metric.key === 'bloodPressure'">
                  {{
                    userStore.profile.recentSystolic
                      ? userStore.profile.recentSystolic + '/' + userStore.profile.recentDiastolic
                      : '–'
                  }}
                </template>
                <template v-else-if="metric.key === 'respiration'">
                  <template v-if="userStore.profile.recentRespiration">
                    {{ userStore.profile.recentRespiration }}
                    <span class="text-xs font-normal text-muted">brpm</span>
                  </template>
                  <template v-else>–</template>
                </template>
                <template v-else-if="metric.key === 'skinTemp'">
                  <template v-if="userStore.profile.recentSkinTemp != null">
                    {{
                      formatSkinTemperature(
                        userStore.profile.recentSkinTemp,
                        userStore.profile.temperatureUnits || 'Celsius'
                      )
                    }}
                  </template>
                  <template v-else>–</template>
                </template>
                <template v-else-if="metric.key === 'vo2max'">
                  {{ userStore.profile.recentVo2max || '–' }}
                </template>
              </div>
              <TrendIndicator
                v-if="getValueForKey(metric.key) && getHistoryForKey(metric.key).length > 0"
                :current="getValueForKey(metric.key)"
                :previous="getHistoryForKey(metric.key)"
                :type="
                  metric.key === 'rhr' || metric.key === 'fatigue' || metric.key === 'stress'
                    ? 'lower-is-better'
                    : 'higher-is-better'
                "
                compact
                icon-only
                show-value
              />
            </div>
          </div>
        </div>

        <!-- Sleep Stages Breakdown -->
        <div
          v-if="
            userStore.profile.recentSleepDeep ||
            userStore.profile.recentSleepRem ||
            userStore.profile.recentSleepLight ||
            userStore.profile.recentSleepAwake
          "
          class="mt-4 pt-4 border-t border-default"
        >
          <div class="flex items-center justify-between mb-2">
            <p class="text-xs font-medium text-muted">
              {{ t('athlete_profile_sleep_stages') }}
            </p>
            <p class="text-2xs font-medium text-muted">
              {{ t('athlete_profile_sleep_total', { time: formatSleepTime(sleepStageTotalSecs) }) }}
            </p>
          </div>
          <div class="h-2 w-full rounded-full overflow-hidden flex bg-elevated">
            <UTooltip
              v-if="userStore.profile.recentSleepDeep"
              :text="
                t('athlete_profile_sleep_deep_time', {
                  time: formatSleepTime(userStore.profile.recentSleepDeep)
                })
              "
              class="h-full shrink-0"
              :style="{
                width: (userStore.profile.recentSleepDeep / sleepStageTotalSecs) * 100 + '%'
              }"
            >
              <div class="h-full w-full bg-data-indigo" />
            </UTooltip>
            <UTooltip
              v-if="userStore.profile.recentSleepRem"
              :text="`REM: ${formatSleepTime(userStore.profile.recentSleepRem)}`"
              class="h-full shrink-0"
              :style="{
                width: (userStore.profile.recentSleepRem / sleepStageTotalSecs) * 100 + '%'
              }"
            >
              <div class="h-full w-full bg-data-indigo/65" />
            </UTooltip>
            <UTooltip
              v-if="userStore.profile.recentSleepLight"
              :text="
                t('athlete_profile_sleep_light_time', {
                  time: formatSleepTime(userStore.profile.recentSleepLight)
                })
              "
              class="h-full shrink-0"
              :style="{
                width: (userStore.profile.recentSleepLight / sleepStageTotalSecs) * 100 + '%'
              }"
            >
              <div class="h-full w-full bg-data-indigo/35" />
            </UTooltip>
            <UTooltip
              v-if="userStore.profile.recentSleepAwake"
              :text="
                t('athlete_profile_sleep_awake_time', {
                  time: formatSleepTime(userStore.profile.recentSleepAwake)
                })
              "
              class="h-full shrink-0"
              :style="{
                width: (userStore.profile.recentSleepAwake / sleepStageTotalSecs) * 100 + '%'
              }"
            >
              <div class="h-full w-full bg-accented" />
            </UTooltip>
          </div>
          <div class="flex items-center gap-4 mt-2">
            <div class="flex items-center gap-1.5">
              <div class="w-1.5 h-1.5 rounded-full bg-data-indigo" />
              <span class="text-2xs text-muted">{{ t('athlete_profile_sleep_deep') }}</span>
            </div>
            <div class="flex items-center gap-1.5">
              <div class="w-1.5 h-1.5 rounded-full bg-data-indigo/65" />
              <span class="text-2xs text-muted">REM</span>
            </div>
            <div class="flex items-center gap-1.5">
              <div class="w-1.5 h-1.5 rounded-full bg-data-indigo/35" />
              <span class="text-2xs text-muted">{{ t('athlete_profile_sleep_light') }}</span>
            </div>
            <div v-if="userStore.profile.recentSleepAwake" class="flex items-center gap-1.5">
              <div class="w-1.5 h-1.5 rounded-full bg-accented" />
              <span class="text-2xs text-muted">{{ t('athlete_profile_sleep_awake') }}</span>
            </div>
          </div>
        </div>
      </button>

      <!-- Upcoming Events Section -->
      <div v-if="showHydrationSection" :class="profileModuleStaticClass">
        <DashboardHydrationQuickCard
          :nutrition="todayNutrition"
          :date="dayKey"
          :loading="loadingNutrition"
          embedded
          embedded-plain
          @refresh="fetchTodayNutrition"
        />
      </div>

      <!-- Upcoming Events Section -->
      <div v-if="showUpcomingEventsSection" :class="profileModuleStaticClass">
        <div class="flex items-center justify-between mb-3">
          <div class="flex items-center gap-2">
            <p class="text-sm font-semibold text-highlighted">
              {{ t('athlete_profile_upcoming_events') }}
            </p>
            <UBadge color="neutral" variant="soft" size="xs">
              {{ upcomingEvents.length }}
            </UBadge>
          </div>
          <UButton
            :aria-label="$t({ key: 'a11y_view_all', ns: 'common' })"
            to="/events"
            size="xs"
            color="neutral"
            variant="ghost"
            icon="i-ph-arrow-right-bold"
          />
        </div>

        <div class="space-y-2">
          <NuxtLink
            v-for="event in upcomingEvents"
            :key="event.id"
            :to="`/events/${event.id}`"
            class="group flex items-center gap-3 rounded-lg p-2 hover:bg-default transition-colors"
          >
            <div
              class="flex flex-col items-center justify-center w-10 h-10 rounded-lg bg-default border border-default text-toned shrink-0"
            >
              <span class="text-xs font-semibold leading-none">{{
                formatLocalizedDate(event.date, { month: 'short', timeZone: 'UTC' })
              }}</span>
              <span class="text-sm font-semibold">{{ formatDateUTC(event.date, 'd') }}</span>
            </div>

            <div class="min-w-0 flex-1">
              <p class="text-sm font-semibold text-highlighted truncate">
                {{ event.title }}
              </p>
              <p class="text-xs text-muted">
                {{ formatEventMeta(event) }}
              </p>
            </div>

            <span class="text-xs font-medium text-muted shrink-0">
              {{ formatDaysUntilEvent(event) }}
            </span>
            <UIcon
              name="i-ph-caret-right-bold"
              class="w-4 h-4 text-dimmed group-hover:text-primary transition-colors"
            />
          </NuxtLink>
        </div>
      </div>
    </div>

    <LazyDashboardAthleteProfileSettingsModal
      v-if="hasSettingsModalOpened"
      v-model:open="showSettingsModal"
    />
  </UCard>
</template>

<script setup lang="ts">
  import { formatReadiness, readinessPercent } from '#shared/readiness'
  import { useTranslate } from '@tolgee/vue'
  import { calendarDaysBetween, eventLastDay, isMultiDayEventRunning } from '#shared/event-dates'
  import { countries } from '~/utils/countries'
  import { formatHeight, formatPace, formatSkinTemperature, LBS_TO_KG } from '~/utils/metrics'
  import { normalizeStressScore, withSleepHours } from '~/utils/wellness'

  const { t } = useTranslate('dashboard')
  const { t: tEvents } = useTranslate('events')
  const userStore = useUserStore()

  const profileModuleClass = 'group block w-full py-4 text-left first:pt-0 last:pb-0'

  const profileModuleStaticClass = 'w-full py-4 last:pb-0'
  const integrationStore = useIntegrationStore()
  const profileCountry = computed(() =>
    countries.find((c) => c.code === userStore.profile?.country)
  )
  const { formatDateUTC, getUserLocalDate } = useFormat()
  const { formatLocalizedDate } = useLocalizedDate()
  const { checkProfileStale, checkWellnessStale } = useDataStatus()

  const isGarminConnected = computed(() => {
    return (
      integrationStore.integrationStatus?.integrations?.some((i: any) => i.provider === 'garmin') ??
      false
    )
  })

  const isOnboarded = computed(() => {
    // 1. Check if Intervals is connected (current behavior)
    if (integrationStore.intervalsConnected) return true

    // 2. Check if ANY integration is connected (Authorized Application)
    if ((integrationStore.integrationStatus?.integrations?.length || 0) > 0) return true

    // 3. Check if user has ANY data (Workouts, Nutrition, or Wellness)
    if (
      userStore.dataSyncStatus?.workouts ||
      userStore.dataSyncStatus?.nutrition ||
      userStore.dataSyncStatus?.wellness
    )
      return true

    return false
  })

  const hasWellnessSummary = computed(() => {
    const profile = userStore.profile
    if (!profile) return false

    return (
      profile.latestWellnessDate != null ||
      profile.recentHRV != null ||
      profile.restingHr != null ||
      profile.recentSleep != null ||
      profile.recentRecoveryScore != null ||
      profile.recentBodyFat != null ||
      profile.recentReadiness != null ||
      profile.recentFatigue != null ||
      profile.recentStress != null ||
      profile.recentMood != null ||
      profile.recentSpO2 != null ||
      profile.recentRespiration != null ||
      profile.recentSkinTemp != null ||
      profile.recentVo2max != null ||
      profile.recentSystolic != null ||
      profile.recentDiastolic != null
    )
  })

  const props = defineProps<{
    todayNutrition?: any
    today?: string
    events?: any[] | null
    pmcData?: any
    pmcLoading?: boolean
  }>()

  const emit = defineEmits(['open-wellness', 'open-training-load', 'refresh-nutrition'])

  const showSettingsModal = ref(false)
  const hasSettingsModalOpened = useOpenedOnce(showSettingsModal)

  const defaultSettings = computed(() => ({
    profileInfo: {
      metrics: [
        { key: 'maxHr', label: 'Max HR', visible: false },
        { key: 'restingHr', label: 'Resting HR', visible: false },
        { key: 'lthr', label: 'LTHR', visible: false },
        { key: 'age', label: 'Age', visible: false },
        { key: 'height', label: 'Height', visible: false }
      ]
    },
    trainingLoad: {
      metrics: [
        { key: 'ctl', label: 'CTL (Fitness)', visible: true },
        { key: 'atl', label: 'ATL (Fatigue)', visible: true },
        { key: 'tsb', label: 'TSB (Form)', visible: true }
      ]
    },
    corePerformance: {
      metrics: [
        { key: 'ftp', label: 'Default FTP', visible: userStore.usesPower },
        { key: 'rideFtp', label: 'Ride FTP', visible: false },
        { key: 'runFtp', label: 'Run FTP', visible: false },
        { key: 'swimFtp', label: 'Swim FTP', visible: false },
        { key: 'skiFtp', label: 'Ski FTP', visible: false },
        { key: 'weight', label: 'Weight', visible: true },
        { key: 'wKg', label: 'Default W/kg', visible: userStore.usesPower },
        { key: 'wPrime', label: "W' (W-Prime)", visible: false },
        { key: 'thresholdPace', label: 'Threshold Pace', visible: false }
      ]
    },
    wellness: {
      metrics: [
        { key: 'sleep', label: 'Sleep', visible: false },
        { key: 'hrv', label: 'HRV', visible: false },
        { key: 'rhr', label: 'RHR', visible: false },
        { key: 'bodyFat', label: 'Body Fat %', visible: false },
        { key: 'recovery', label: 'Recovery %', visible: false },
        { key: 'readiness', label: 'Readiness', visible: false },
        { key: 'fatigue', label: 'Fatigue', visible: false },
        { key: 'stress', label: 'Stress', visible: false },
        { key: 'mood', label: 'Mood', visible: false },
        { key: 'spO2', label: 'SpO2', visible: false },
        { key: 'bloodPressure', label: 'Blood Pressure', visible: false },
        { key: 'respiration', label: 'Respiration', visible: false },
        { key: 'skinTemp', label: 'Skin Temp', visible: false },
        { key: 'vo2max', label: 'VO2 Max', visible: false }
      ]
    },
    hydration: {
      enabled: false
    },
    upcomingEvents: {
      enabled: false
    }
  }))

  const settings = computed(() => {
    const userSettings = userStore.user?.dashboardSettings?.athleteProfile
    if (userSettings) {
      return { ...defaultSettings.value, ...userSettings }
    }
    return defaultSettings.value
  })

  type MetricSectionKey = 'profileInfo' | 'trainingLoad' | 'corePerformance' | 'wellness'

  const getVisibleMetrics = (sectionKey: MetricSectionKey) => {
    return (
      settings.value[sectionKey]?.metrics || defaultSettings.value[sectionKey].metrics
    ).filter((m: any) => m.visible)
  }

  const showUpcomingEventsSection = computed(() => {
    return (settings.value.upcomingEvents?.enabled ?? false) && upcomingEvents.value.length > 0
  })
  const showHydrationSection = computed(() => {
    return (settings.value.hydration?.enabled ?? false) && nutritionEnabled.value
  })

  const metricConfigs = computed<Record<string, any>>(() => ({
    // Profile Info
    maxHr: {
      label: t.value('athlete_profile_max_hr')
    },
    restingHr: {
      label: t.value('athlete_profile_resting_hr')
    },
    lthr: {
      label: 'LTHR'
    },
    age: {
      label: t.value('athlete_profile_age')
    },
    height: {
      label: t.value('athlete_profile_height')
    },
    // Training Load
    ctl: {
      label: 'CTL',
      sublabel: t.value('athlete_profile_sub_fitness')
    },
    atl: {
      label: 'ATL',
      sublabel: t.value('athlete_profile_sub_fatigue')
    },
    tsb: {
      label: 'TSB',
      sublabel: t.value('athlete_profile_sub_form')
    },
    // Core Performance
    ftp: {
      label: t.value('athlete_profile_default_ftp')
    },
    rideFtp: {
      label: t.value('athlete_profile_ride_ftp')
    },
    runFtp: {
      label: t.value('athlete_profile_run_ftp')
    },
    swimFtp: {
      label: t.value('athlete_profile_swim_ftp')
    },
    skiFtp: {
      label: t.value('athlete_profile_ski_ftp')
    },
    weight: {
      label: t.value('athlete_profile_weight')
    },
    wKg: {
      label: t.value('athlete_profile_default_wkg')
    },
    wPrime: {
      label: "W'"
    },
    thresholdPace: {
      label: t.value('athlete_profile_pace')
    },
    // Wellness
    sleep: {
      label: t.value('athlete_profile_short_sleep')
    },
    hrv: {
      label: 'HRV'
    },
    rhr: {
      label: 'RHR'
    },
    bodyFat: {
      label: t.value('athlete_profile_short_body_fat')
    },
    recovery: {
      label: t.value('athlete_profile_short_recovery')
    },
    readiness: {
      label: t.value('athlete_profile_short_readiness')
    },
    fatigue: {
      label: t.value('athlete_profile_short_fatigue')
    },
    stress: {
      label: t.value('athlete_profile_short_stress')
    },
    mood: {
      label: t.value('athlete_profile_short_mood')
    },
    spO2: {
      label: 'SPO2'
    },
    bloodPressure: {
      label: t.value('athlete_profile_short_blood_pressure')
    },
    respiration: {
      label: t.value('athlete_profile_short_respiration')
    },
    skinTemp: {
      label: t.value('athlete_profile_short_temp')
    },
    vo2max: {
      label: t.value('athlete_profile_short_vo2max')
    }
  }))

  const localPmcData = ref<any>(null)
  const localPmcLoading = ref(false)
  const hasProvidedPmc = computed(() => props.pmcData !== undefined)
  const pmcData = computed(() => (hasProvidedPmc.value ? props.pmcData : localPmcData.value))
  const pmcLoading = computed(() =>
    hasProvidedPmc.value ? Boolean(props.pmcLoading) : localPmcLoading.value
  )
  const ftpHistory = usePageState<any[]>('today:ftpHistory', () => [])
  const wellnessHistory = usePageState<any[]>('today:wellnessHistory', () => [])
  const weightHistory = usePageState<any[]>('today:weightHistory', () => [])
  const localUpcomingEvents = ref<any[]>([])
  const hasProvidedEvents = computed(() => props.events !== undefined)
  const { today: localToday } = useLocalDay()
  const dayKey = computed(() => props.today ?? localToday.value)
  const athleteDay = computed(() => new Date(dayKey.value))
  const filterUpcomingEvents = (events: any[]) =>
    events
      .filter(
        (event: any) =>
          !Number.isNaN(new Date(event?.date).getTime()) && eventLastDay(event) >= dayKey.value
      )
      .slice(0, 3)
  const upcomingEvents = computed(() => {
    const events = hasProvidedEvents.value ? props.events : localUpcomingEvents.value
    return Array.isArray(events) ? filterUpcomingEvents(events) : []
  })
  const localTodayNutrition = ref<any>(null)
  const hasProvidedNutrition = computed(() => props.todayNutrition !== undefined)
  const todayNutrition = computed(() =>
    hasProvidedNutrition.value ? props.todayNutrition : localTodayNutrition.value
  )
  const loadingNutrition = ref(false)
  const nutritionEnabled = computed(
    () =>
      userStore.profile?.nutritionTrackingEnabled !== false &&
      userStore.user?.nutritionTrackingEnabled !== false
  )

  const wKgHistory = computed(() => {
    if (!ftpHistory.value.length || !weightHistory.value.length) return []

    return weightHistory.value
      .map((w) => {
        // Weights are calendar days; `day` is the athlete's local date of the FTP.
        const day = String(w.date).slice(0, 10)
        const ftp = ftpHistory.value.findLast((entry) => entry.day <= day)?.ftp
        if (!ftp || !w.weight) return null
        return ftp / w.weight
      })
      .filter((v) => v !== null) as number[]
  })

  const profileStatus = computed(() =>
    checkProfileStale(userStore.profile?.profileLastUpdated, userStore.profile?.latestWorkoutDate)
  )

  const wellnessStatus = computed(() => checkWellnessStale(userStore.profile?.latestWellnessDate))
  const trainingLoadDisplayMode = computed(
    () => userStore.user?.dashboardSettings?.trainingLoad?.displayMode || 'adjusted'
  )
  const sleepStageTotalSecs = computed(() => {
    const fromSleepHours = (userStore.profile?.recentSleep || 0) * 3600
    const fromStages =
      (userStore.profile?.recentSleepDeep || 0) +
      (userStore.profile?.recentSleepRem || 0) +
      (userStore.profile?.recentSleepLight || 0) +
      (userStore.profile?.recentSleepAwake || 0)

    return Math.max(1, Math.round(Math.max(fromSleepHours, fromStages)))
  })

  const needsTrainingLoad = computed(() => getVisibleMetrics('trainingLoad').length > 0)
  const needsFtpHistory = computed(() => {
    if (!integrationStore.intervalsConnected) return false
    const visible = getVisibleMetrics('corePerformance')
    return visible.some((m: any) => m.key === 'ftp' || m.key === 'wKg')
  })
  const needsWeightHistory = computed(() => {
    const visible = getVisibleMetrics('corePerformance')
    return visible.some((m: any) => m.key === 'weight' || m.key === 'wKg')
  })
  const needsWellnessHistory = computed(
    () => hasWellnessSummary.value && getVisibleMetrics('wellness').length > 0
  )
  const needsUpcomingEvents = computed(() => Boolean(settings.value.upcomingEvents?.enabled))

  const fetchPage = usePageFetch()
  async function fetchHistoryData() {
    const shouldFetchPmc = needsTrainingLoad.value && !hasProvidedPmc.value
    const shouldFetchEvents = needsUpcomingEvents.value && !hasProvidedEvents.value
    localPmcLoading.value = shouldFetchPmc
    try {
      const today = athleteDay.value
      // The day is a UTC calendar date; local date arithmetic gains a day across a clock change.
      const start = new Date(today.getTime() - 7 * 86_400_000)

      const startDate = start.toISOString().split('T')[0]
      const endDate = today.toISOString().split('T')[0]

      const [pmc, ftp, wellness, weight, events] = await Promise.all([
        shouldFetchPmc
          ? ($fetch as any)('/api/performance/pmc', {
              // Today and the seven days it is compared with
              query: { days: 8, displayMode: trainingLoadDisplayMode.value }
            }).catch(() => null)
          : Promise.resolve(localPmcData.value),
        needsFtpHistory.value
          ? fetchPage('/api/performance/ftp-evolution', {
              query: { includeEstimates: 'false' }
            }).catch(() => [])
          : Promise.resolve(null),
        needsWellnessHistory.value
          ? fetchPage(`/api/wellness/trend?startDate=${startDate}&endDate=${endDate}`).catch(
              () => []
            )
          : Promise.resolve(null),
        needsWeightHistory.value
          ? fetchPage('/api/performance/weight-evolution').catch(() => [])
          : Promise.resolve(null),
        shouldFetchEvents ? ($fetch as any)('/api/events').catch(() => []) : Promise.resolve(null)
      ])

      if (shouldFetchPmc) {
        localPmcData.value = pmc
      }
      if (ftp !== null) {
        ftpHistory.value = (ftp as any)?.data || []
      }
      if (wellness !== null) {
        wellnessHistory.value = Array.isArray(wellness) ? wellness : []
      }
      if (weight !== null) {
        weightHistory.value = (weight as any)?.data || []
      }
      if (events !== null) {
        localUpcomingEvents.value = Array.isArray(events) ? events : []
      }
    } catch (e) {
      console.error('Failed to load history data', e)
    } finally {
      localPmcLoading.value = false
    }
  }

  async function fetchTodayNutrition() {
    if (hasProvidedNutrition.value) {
      loadingNutrition.value = false
      emit('refresh-nutrition')
      return
    }
    if (!showHydrationSection.value) {
      localTodayNutrition.value = null
      loadingNutrition.value = false
      return
    }

    loadingNutrition.value = true
    try {
      localTodayNutrition.value = await ($fetch as any)(`/api/nutrition/${dayKey.value}`)
    } catch (error: any) {
      if (error?.statusCode !== 404) {
        console.error('Failed to load athlete profile hydration data:', error)
      }
      localTodayNutrition.value = null
    } finally {
      loadingNutrition.value = false
    }
  }

  function getTSBTextColor(tsb: number | undefined) {
    const val = tsb ?? 0
    if (val >= 5) return 'text-success'
    if (val < -30) return 'text-error'
    if (val < -10) return 'text-warning'
    return 'text-highlighted'
  }

  const readinessOrigin = computed(() => ({
    readinessOutOf: userStore.profile?.recentReadinessOutOf
  }))

  function getValueForKey(key: string) {
    if (!userStore.profile) return null
    if (key === 'sleep') return userStore.profile.recentSleep
    if (key === 'hrv') return userStore.profile.recentHRV
    if (key === 'rhr') return userStore.profile.restingHr
    if (key === 'bodyFat') return userStore.profile.recentBodyFat
    if (key === 'recovery') return userStore.profile.recentRecoveryScore
    if (key === 'readiness') {
      const readiness = userStore.profile.recentReadiness
      return readiness == null ? null : readinessPercent(readiness, readinessOrigin.value)
    }
    if (key === 'fatigue') return userStore.profile.recentFatigue
    if (key === 'stress') return normalizeStressScore(userStore.profile.recentStress)
    if (key === 'mood') return userStore.profile.recentMood
    if (key === 'spO2') return userStore.profile.recentSpO2
    if (key === 'bloodPressure') return userStore.profile.recentSystolic // Use systolic for trend
    if (key === 'respiration') return userStore.profile.recentRespiration
    if (key === 'skinTemp') return userStore.profile.recentSkinTemp
    if (key === 'vo2max') return userStore.profile.recentVo2max
    return null
  }

  /** The day of the reading that the card shows for this metric. */
  function getReadingDay(key: string) {
    const profile = userStore.profile
    const date =
      key === 'sleep'
        ? profile?.recentSleepDate
        : key === 'bodyFat'
          ? profile?.recentBodyFatDate
          : profile?.latestWellnessDate
    return date ? new Date(date).toISOString().slice(0, 10) : null
  }

  function getHistoryForKey(key: string) {
    // The shown reading is compared with the days before it, not with itself.
    const day = getReadingDay(key)
    const history = day
      ? wellnessHistory.value.filter((d: any) => d.date < day)
      : wellnessHistory.value
    if (!history.length) return []
    if (key === 'sleep')
      return history.map((d: any) => withSleepHours(d).sleepHours).filter((v: any) => v != null)
    if (key === 'hrv') return history.map((d: any) => d.hrv).filter((v: any) => v != null)
    if (key === 'rhr') return history.map((d: any) => d.restingHr).filter((v: any) => v != null)
    if (key === 'bodyFat') return history.map((d: any) => d.bodyFat).filter((v: any) => v != null)
    if (key === 'recovery')
      return history.map((d: any) => d.recoveryScore).filter((v: any) => v != null)
    if (key === 'readiness')
      return history
        .filter((d: any) => d.readiness != null)
        .map((d: any) => readinessPercent(d.readiness, d))
    if (key === 'fatigue') return history.map((d: any) => d.fatigue).filter((v: any) => v != null)
    if (key === 'stress')
      return history.map((d: any) => normalizeStressScore(d.stress)).filter((v: any) => v != null)
    if (key === 'mood') return history.map((d: any) => d.mood).filter((v: any) => v != null)
    if (key === 'spO2') return history.map((d: any) => d.spO2).filter((v: any) => v != null)
    if (key === 'bloodPressure')
      return history.map((d: any) => d.systolic).filter((v: any) => v != null)
    if (key === 'respiration')
      return history.map((d: any) => d.respiration).filter((v: any) => v != null)
    if (key === 'skinTemp') return history.map((d: any) => d.skinTemp).filter((v: any) => v != null)
    if (key === 'vo2max') return history.map((d: any) => d.vo2max).filter((v: any) => v != null)
    return []
  }

  const historyFetchKey = computed(() =>
    isOnboarded.value
      ? [
          dayKey.value,
          trainingLoadDisplayMode.value,
          integrationStore.intervalsConnected,
          integrationStore.whoopConnected,
          needsTrainingLoad.value,
          needsFtpHistory.value,
          needsWeightHistory.value,
          needsWellnessHistory.value,
          needsUpcomingEvents.value
        ].join('|')
      : null
  )

  // The server loads them for the first page
  const historyDelivered = usePageState<string | null>('today:history', () => null)
  if (import.meta.server) {
    const reads = useServerReads()
    onServerPrefetch(async () => {
      if (!historyFetchKey.value) return
      if (await reads.isComplete(fetchHistoryData)) historyDelivered.value = historyFetchKey.value
    })
  } else {
    if (historyFetchKey.value && historyDelivered.value !== historyFetchKey.value) {
      void fetchHistoryData()
    }
    historyDelivered.value = null
    watch(historyFetchKey, (key) => {
      if (key) void fetchHistoryData()
    })
  }

  watch(
    [isOnboarded, showHydrationSection],
    ([onboarded, showHydration]) => {
      if (hasProvidedNutrition.value) return
      if (onboarded && showHydration) {
        void fetchTodayNutrition()
      } else {
        localTodayNutrition.value = null
      }
    },
    { immediate: true }
  )

  function formatWellnessDate(dateStr: string): string {
    const date = new Date(dateStr)
    const today = athleteDay.value
    const yesterday = new Date(today.getTime() - 86_400_000)

    const dStr = formatDateUTC(date, 'yyyy-MM-dd')
    const tStr = formatDateUTC(today, 'yyyy-MM-dd')
    const yStr = formatDateUTC(yesterday, 'yyyy-MM-dd')

    if (dStr === tStr) return t.value('athlete_profile_date_today')
    if (dStr === yStr) return t.value('athlete_profile_date_yesterday')

    const diffDays = Math.floor((today.getTime() - date.getTime()) / (1000 * 60 * 60 * 24))
    if (diffDays > 1 && diffDays < 7) {
      return t.value('athlete_profile_days_ago', { count: diffDays })
    }
    return formatLocalizedDate(date, { month: 'short', day: 'numeric', timeZone: 'UTC' })
  }

  function isToday(dateStr: string): boolean {
    return formatDateUTC(new Date(dateStr), 'yyyy-MM-dd') === dayKey.value
  }

  function formatDaysUntilEvent(event: any): string {
    if (Number.isNaN(new Date(event.date).getTime())) return ''
    if (isMultiDayEventRunning(event, dayKey.value)) return tEvents.value('table_running')

    const days = calendarDaysBetween(dayKey.value, event.date)
    if (days <= 0) return t.value('athlete_profile_date_today_title')
    return t.value('athlete_profile_days_until', { count: days })
  }

  function formatEventMeta(event: any): string {
    const storedType = event?.subType || event?.type
    const type = storedType
      ? eventTypeLabel(tEvents.value, storedType)
      : t.value('athlete_profile_event')
    const location = [event?.city, event?.country].filter(Boolean).join(', ')
    if (location) return `${type} · ${location}`
    return type
  }

  function formatSleepTime(seconds: number): string {
    const h = Math.floor(seconds / 3600)
    const m = Math.floor((seconds % 3600) / 60)
    if (h > 0) return `${h}h ${m}m`
    return `${m}m`
  }
</script>
