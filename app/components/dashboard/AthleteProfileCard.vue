<template>
  <UCard
    v-if="isOnboarded"
    :ui="{
      root: 'rounded-none sm:rounded-lg shadow-none sm:shadow',
      header: 'px-4 sm:px-6',
      body: 'p-0 sm:p-6'
    }"
    class="flex flex-col overflow-hidden"
  >
    <template #header>
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-2">
          <UIcon name="i-heroicons-user-circle" class="w-5 h-5 text-primary-500" />
          <h3 class="font-bold text-sm tracking-tight uppercase">
            {{ t('athlete_profile_header') }}
          </h3>
        </div>
        <div class="flex items-center gap-1">
          <UButton
            to="/profile/settings"
            icon="i-heroicons-pencil"
            color="neutral"
            variant="ghost"
            size="xs"
            class="rounded-full"
            :aria-label="t('athlete_profile_edit_settings')"
          />
          <UButton
            icon="i-heroicons-cog-6-tooth"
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
    <div
      v-if="userStore?.loading && !userStore?.profile"
      class="space-y-4 animate-pulse flex-grow px-4 sm:px-0"
    >
      <div>
        <div class="h-4 bg-gray-200 dark:bg-gray-700 rounded w-32 mb-2" />
        <div class="text-xs text-gray-400">{{ t('athlete_profile_loading') }}</div>
      </div>
      <div class="pt-2 border-t space-y-2">
        <div class="flex justify-between">
          <div class="h-3 bg-gray-200 dark:bg-gray-700 rounded w-16" />
          <div class="h-3 bg-gray-200 dark:bg-gray-700 rounded w-20" />
        </div>
        <div class="flex justify-between">
          <div class="h-3 bg-gray-200 dark:bg-gray-700 rounded w-20" />
          <div class="h-3 bg-gray-200 dark:bg-gray-700 rounded w-16" />
        </div>
        <div class="flex justify-between">
          <div class="h-3 bg-gray-200 dark:bg-gray-700 rounded w-24" />
          <div class="h-3 bg-gray-200 dark:bg-gray-700 rounded w-16" />
        </div>
      </div>
    </div>

    <!-- Actual profile data -->
    <div v-else-if="userStore?.profile" class="space-y-0 sm:space-y-4 flex-grow">
      <!-- Profile Info Card - Clickable -->
      <NuxtLink to="/profile/athlete" :class="profileModuleClass">
        <div class="flex items-center justify-between mb-3">
          <p
            class="text-[10px] font-bold text-gray-500 dark:text-gray-400 uppercase tracking-widest"
          >
            {{ t('athlete_profile_header') }}
          </p>
          <div class="flex items-center gap-2">
            <UTooltip v-if="profileStatus.isStale" :text="profileStatus.label">
              <UIcon name="i-heroicons-exclamation-triangle" class="w-4 h-4 text-amber-500" />
            </UTooltip>
            <UButton
              size="xs"
              color="neutral"
              variant="ghost"
              icon="i-heroicons-arrow-path"
              :loading="userStore?.generating"
              @click.prevent="userStore?.generateProfile"
            >
              {{ t('header_sync') }}
            </UButton>
            <UIcon
              name="i-heroicons-chevron-right"
              class="w-4 h-4 text-gray-500 dark:text-gray-400 group-hover:text-primary-500 transition-colors"
            />
          </div>
        </div>

        <div class="mb-3">
          <div class="flex items-baseline gap-2">
            <div class="flex items-center gap-2">
              <span
                v-if="
                  userStore.profile.country &&
                  countries.find((c) => c.code === userStore.profile.country)
                "
                class="text-2xl"
                :title="countries.find((c) => c.code === userStore.profile.country)?.name"
              >
                {{ countries.find((c) => c.code === userStore.profile.country)?.flag }}
              </span>
              <p class="font-bold text-lg text-gray-900 dark:text-white">
                {{ userStore.profile.name || t('athlete_profile_default_name') }}
              </p>
            </div>
            <p
              v-if="userStore.profile.age"
              class="text-gray-500 dark:text-gray-400 text-xs font-bold uppercase tracking-widest"
            >
              {{ userStore.profile.age }}
              <span class="text-[9px] opacity-70">{{ t('athlete_profile_years_short') }}</span>
            </p>
          </div>
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-2 2xl:grid-cols-3 gap-3">
          <div
            v-for="metric in getVisibleMetrics('profileInfo')"
            :key="metric.key"
            class="space-y-1"
          >
            <div class="flex items-center gap-1 text-[10px] font-bold text-gray-500 uppercase">
              <UIcon
                :name="metricConfigs[metric.key].icon"
                class="w-3 h-3"
                :class="metricConfigs[metric.key].iconColor"
              />
              {{ metricConfigs[metric.key].label }}
            </div>
            <div class="whitespace-nowrap text-sm font-bold text-gray-900 dark:text-white">
              <template v-if="metric.key === 'maxHr'">
                <template v-if="userStore.currentMaxHr"
                  >{{ userStore.currentMaxHr }}
                  <span class="text-[9px] opacity-70">bpm</span></template
                >
                <template v-else-if="userStore.profile.estimatedMaxHR"
                  >~{{ userStore.profile.estimatedMaxHR }}
                  <span class="text-[9px] opacity-70">bpm</span></template
                >
                <UButton
                  v-else
                  :aria-label="$t({ key: 'a11y_edit', ns: 'common' })"
                  to="/profile/settings"
                  icon="i-heroicons-pencil"
                  color="neutral"
                  variant="soft"
                  size="xs"
                  class="-my-1"
                  @click.stop
                />
              </template>
              <template v-else-if="metric.key === 'restingHr'">
                <template v-if="userStore.profile.restingHr"
                  >{{ userStore.profile.restingHr }}
                  <span class="text-[9px] opacity-70">bpm</span></template
                >
                <UButton
                  v-else
                  :aria-label="$t({ key: 'a11y_edit', ns: 'common' })"
                  to="/profile/settings"
                  icon="i-heroicons-pencil"
                  color="neutral"
                  variant="soft"
                  size="xs"
                  class="-my-1"
                  @click.stop
                />
              </template>
              <template v-else-if="metric.key === 'lthr'">
                <template v-if="userStore.currentLthr"
                  >{{ userStore.currentLthr }}
                  <span class="text-[9px] opacity-70">bpm</span></template
                >
                <UButton
                  v-else
                  :aria-label="$t({ key: 'a11y_edit', ns: 'common' })"
                  to="/profile/settings"
                  icon="i-heroicons-pencil"
                  color="neutral"
                  variant="soft"
                  size="xs"
                  class="-my-1"
                  @click.stop
                />
              </template>
              <template v-else-if="metric.key === 'age'">
                {{ userStore.profile.age || 'N/A' }}
                <span class="text-[9px] opacity-70">{{ t('athlete_profile_years_short') }}</span>
              </template>
              <template v-else-if="metric.key === 'height'">
                <span class="font-bold">{{
                  formatHeight(userStore.profile.height, userStore.profile.heightUnits)
                }}</span>
              </template>
            </div>
          </div>
        </div>
      </NuxtLink>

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
          <p
            class="text-[10px] font-bold text-purple-600 dark:text-purple-400 uppercase tracking-widest"
          >
            {{ t('athlete_profile_training_load_form') }}
          </p>
          <UIcon
            name="i-heroicons-chevron-right"
            class="w-4 h-4 text-gray-500 dark:text-gray-400 group-hover:text-primary-500 transition-colors"
          />
        </div>

        <div
          v-if="pmcLoading"
          class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-2 2xl:grid-cols-3 gap-3 animate-pulse"
        >
          <div v-for="i in 3" :key="i" class="h-8 bg-gray-200 dark:bg-gray-700 rounded-lg" />
        </div>

        <div
          v-else-if="pmcData?.summary"
          class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-2 2xl:grid-cols-3 gap-3"
        >
          <div
            v-for="metric in getVisibleMetrics('trainingLoad')"
            :key="metric.key"
            class="space-y-1"
          >
            <div class="flex items-center gap-1 text-[10px] font-bold text-gray-500 uppercase">
              <UIcon
                :name="metricConfigs[metric.key].icon"
                class="w-3 h-3"
                :class="
                  metric.key === 'tsb'
                    ? getTSBIconColor(pmcData.summary.currentTSB)
                    : 'text-purple-500'
                "
              />
              {{ metricConfigs[metric.key].label }}
              <span class="text-[9px] font-normal lowercase opacity-70"
                >({{ metricConfigs[metric.key].sublabel }})</span
              >
            </div>
            <div class="flex items-center gap-2">
              <div
                class="text-sm font-bold"
                :class="
                  metric.key === 'tsb'
                    ? getTSBTextColor(pmcData.summary.currentTSB)
                    : 'text-gray-900 dark:text-white'
                "
              >
                <template v-if="metric.key === 'ctl'">
                  {{ (pmcData.summary.currentCTL ?? 0).toFixed(0) }}
                </template>
                <template v-else-if="metric.key === 'atl'">
                  {{ (pmcData.summary.currentATL ?? 0).toFixed(0) }}
                </template>
                <template v-else-if="metric.key === 'tsb'">
                  {{ (pmcData.summary.currentTSB ?? 0) > 0 ? '+' : ''
                  }}{{ (pmcData.summary.currentTSB ?? 0).toFixed(0) }}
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
        <div v-else class="text-xs text-gray-500 italic text-center py-1">
          {{ t('athlete_profile_no_training_load') }}
        </div>
      </button>

      <!-- Performance Section - Clickable -->
      <NuxtLink to="/performance" :class="profileModuleClass">
        <div class="flex items-center justify-between mb-3">
          <p
            class="text-[10px] font-bold text-amber-600 dark:text-amber-400 uppercase tracking-widest"
          >
            {{ t('athlete_profile_core_performance') }}
          </p>
          <UIcon
            name="i-heroicons-chevron-right"
            class="w-4 h-4 text-gray-500 dark:text-gray-400 group-hover:text-primary-500 transition-colors"
          />
        </div>
        <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-2 2xl:grid-cols-3 gap-3">
          <div
            v-for="metric in getVisibleMetrics('corePerformance')"
            :key="metric.key"
            class="space-y-1"
          >
            <div class="flex items-center gap-1 text-[10px] font-bold text-gray-500 uppercase">
              <UIcon :name="metricConfigs[metric.key].icon" class="w-3 h-3 text-amber-500" />
              {{ metricConfigs[metric.key].label }}
            </div>
            <div class="flex items-center gap-2">
              <div class="whitespace-nowrap text-sm font-bold text-gray-900 dark:text-white">
                <template v-if="metric.key === 'ftp'">
                  <template v-if="userStore.defaultProfileFtp"
                    >{{ userStore.defaultProfileFtp
                    }}<span class="text-[9px] opacity-70">W</span></template
                  >
                  <UButton
                    v-else
                    :aria-label="$t({ key: 'a11y_edit', ns: 'common' })"
                    to="/profile/settings"
                    icon="i-heroicons-pencil"
                    color="neutral"
                    variant="soft"
                    size="xs"
                    class="-my-1"
                    @click.stop
                  />
                </template>
                <template v-else-if="metric.key === 'rideFtp'">
                  <template v-if="userStore.rideFtp"
                    >{{ userStore.rideFtp }}<span class="text-[9px] opacity-70">W</span></template
                  >
                  <template v-else>N/A</template>
                </template>
                <template v-else-if="metric.key === 'runFtp'">
                  <template v-if="userStore.runFtp"
                    >{{ userStore.runFtp }}<span class="text-[9px] opacity-70">W</span></template
                  >
                  <template v-else>N/A</template>
                </template>
                <template v-else-if="metric.key === 'swimFtp'">
                  <template v-if="userStore.swimFtp"
                    >{{ userStore.swimFtp }}<span class="text-[9px] opacity-70">W</span></template
                  >
                  <template v-else>N/A</template>
                </template>
                <template v-else-if="metric.key === 'skiFtp'">
                  <template v-if="userStore.skiFtp"
                    >{{ userStore.skiFtp }}<span class="text-[9px] opacity-70">W</span></template
                  >
                  <template v-else>N/A</template>
                </template>
                <template v-else-if="metric.key === 'weight'">
                  <template v-if="userStore.displayWeight">
                    {{ userStore.displayWeight.toFixed(1) }}
                    <span class="text-[9px] opacity-70">{{ userStore.weightUnitLabel }}</span>
                  </template>
                  <UButton
                    v-else
                    :aria-label="$t({ key: 'a11y_edit', ns: 'common' })"
                    to="/profile/settings"
                    icon="i-heroicons-pencil"
                    color="neutral"
                    variant="soft"
                    size="xs"
                    class="-my-1"
                    @click.stop
                  />
                </template>
                <template v-else-if="metric.key === 'wKg'">
                  <template v-if="userStore.currentWkg">
                    {{ userStore.currentWkg.toFixed(2) }}
                  </template>
                  <UButton
                    v-else
                    :aria-label="$t({ key: 'a11y_edit', ns: 'common' })"
                    to="/profile/settings"
                    icon="i-heroicons-pencil"
                    color="neutral"
                    variant="soft"
                    size="xs"
                    class="-my-1"
                    @click.stop
                  />
                </template>
                <template v-else-if="metric.key === 'wPrime'">
                  {{
                    userStore.currentWPrime
                      ? (userStore.currentWPrime / 1000).toFixed(1) + 'kJ'
                      : 'N/A'
                  }}
                </template>
                <template v-else-if="metric.key === 'thresholdPace'">
                  {{ userStore.currentThresholdPace || 'N/A' }}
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
      </NuxtLink>

      <!-- Wellness Section - Clickable -->
      <button
        v-if="hasWellnessSummary"
        :class="profileModuleClass"
        @click="
          () => {
            void $emit('open-wellness')
          }
        "
      >
        <div class="flex items-center justify-between mb-3">
          <div class="flex items-center gap-2">
            <p
              class="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-widest"
            >
              {{ t('athlete_profile_wellness') }}
            </p>
            <UiDataAttribution
              v-if="userStore.profile?.wellnessSource === 'garmin'"
              provider="garmin"
              mode="minimal"
              class="opacity-60 grayscale hover:grayscale-0 transition-all ml-1"
            />
            <UTooltip v-if="wellnessStatus.isStale" :text="wellnessStatus.label">
              <UIcon name="i-heroicons-exclamation-triangle" class="w-4 h-4 text-amber-500" />
            </UTooltip>
          </div>
          <UIcon
            name="i-heroicons-chevron-right"
            class="w-4 h-4 text-gray-500 dark:text-gray-400 group-hover:text-primary-500 transition-colors"
          />
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-2 2xl:grid-cols-3 gap-3 sm:gap-4">
          <div v-for="metric in getVisibleMetrics('wellness')" :key="metric.key" class="space-y-1">
            <div class="flex items-center gap-1 text-[10px] font-bold text-gray-500 uppercase">
              <UIcon :name="metricConfigs[metric.key].icon" class="w-3 h-3 text-indigo-500" />
              {{ metricConfigs[metric.key].label }}
            </div>
            <div class="flex items-center gap-2">
              <div class="whitespace-nowrap text-sm font-bold text-gray-900 dark:text-white">
                <template v-if="metric.key === 'sleep'">
                  <template v-if="userStore.profile.recentSleep">
                    {{ userStore.profile.recentSleep.toFixed(1) }}
                    <span class="text-[9px] opacity-70">h</span>
                    <span
                      v-if="
                        userStore.profile.recentSleepDate &&
                        !isToday(userStore.profile.recentSleepDate)
                      "
                      class="text-[9px] font-medium text-gray-500 dark:text-gray-400 normal-case"
                    >
                      · {{ formatWellnessDate(userStore.profile.recentSleepDate) }}
                    </span>
                  </template>
                  <template v-else>N/A</template>
                </template>
                <template v-else-if="metric.key === 'hrv'">
                  <template v-if="userStore.profile.recentHRV">
                    {{ Math.round(userStore.profile.recentHRV) }}
                    <span class="text-[9px] opacity-70">ms</span>
                  </template>
                  <template v-else>N/A</template>
                </template>
                <template v-else-if="metric.key === 'rhr'">
                  <template v-if="userStore.profile.restingHr">
                    {{ userStore.profile.restingHr }} <span class="text-[9px] opacity-70">bpm</span>
                  </template>
                  <template v-else>N/A</template>
                </template>
                <template v-else-if="metric.key === 'bodyFat'">
                  <template v-if="userStore.profile.recentBodyFat != null">
                    {{ userStore.profile.recentBodyFat.toFixed(1) }}
                    <span class="text-[9px] opacity-70">%</span>
                  </template>
                  <template v-else>N/A</template>
                </template>
                <template v-else-if="metric.key === 'recovery'">
                  <template v-if="userStore.profile.recentRecoveryScore">
                    {{ userStore.profile.recentRecoveryScore }}
                    <span class="text-[9px] opacity-70">%</span>
                  </template>
                  <template v-else>N/A</template>
                </template>
                <template v-else-if="metric.key === 'readiness'">
                  {{ userStore.profile.recentReadiness || 'N/A' }}
                </template>
                <template v-else-if="metric.key === 'fatigue'">
                  {{ userStore.profile.recentFatigue || 'N/A' }}
                </template>
                <template v-else-if="metric.key === 'stress'">
                  {{ normalizeStressScore(userStore.profile.recentStress) || 'N/A' }}
                </template>
                <template v-else-if="metric.key === 'mood'">
                  {{ userStore.profile.recentMood || 'N/A' }}
                </template>
                <template v-else-if="metric.key === 'spO2'">
                  <template v-if="userStore.profile.recentSpO2">
                    {{ userStore.profile.recentSpO2 }} <span class="text-[9px] opacity-70">%</span>
                  </template>
                  <template v-else>N/A</template>
                </template>
                <template v-else-if="metric.key === 'bloodPressure'">
                  {{
                    userStore.profile.recentSystolic
                      ? userStore.profile.recentSystolic + '/' + userStore.profile.recentDiastolic
                      : 'N/A'
                  }}
                </template>
                <template v-else-if="metric.key === 'respiration'">
                  <template v-if="userStore.profile.recentRespiration">
                    {{ userStore.profile.recentRespiration }}
                    <span class="text-[9px] opacity-70">brpm</span>
                  </template>
                  <template v-else>N/A</template>
                </template>
                <template v-else-if="metric.key === 'skinTemp'">
                  <template v-if="userStore.profile.recentSkinTemp != null">
                    {{ userStore.profile.recentSkinTemp.toFixed(2) }}
                    <span class="text-[9px] opacity-70">°C</span>
                  </template>
                  <template v-else>N/A</template>
                </template>
                <template v-else-if="metric.key === 'vo2max'">
                  {{ userStore.profile.recentVo2max || 'N/A' }}
                </template>
              </div>
              <TrendIndicator
                v-if="wellnessHistory.length > 0 && getValueForKey(metric.key)"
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
          class="mt-4 pt-4 border-t border-gray-100 dark:border-gray-800"
        >
          <div class="flex items-center justify-between mb-2">
            <p class="text-[9px] font-bold text-gray-400 uppercase tracking-widest">
              {{ t('athlete_profile_sleep_stages') }}
            </p>
            <p class="text-[10px] font-medium text-gray-500">
              {{ t('athlete_profile_sleep_total', { time: formatSleepTime(sleepStageTotalSecs) }) }}
            </p>
          </div>
          <div class="h-2 w-full rounded-full overflow-hidden flex bg-gray-100 dark:bg-gray-800">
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
              <div class="h-full w-full bg-indigo-600" />
            </UTooltip>
            <UTooltip
              v-if="userStore.profile.recentSleepRem"
              :text="`REM: ${formatSleepTime(userStore.profile.recentSleepRem)}`"
              class="h-full shrink-0"
              :style="{
                width: (userStore.profile.recentSleepRem / sleepStageTotalSecs) * 100 + '%'
              }"
            >
              <div class="h-full w-full bg-purple-500" />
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
              <div class="h-full w-full bg-blue-400" />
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
              <div class="h-full w-full bg-rose-400" />
            </UTooltip>
          </div>
          <div class="flex items-center gap-4 mt-2">
            <div class="flex items-center gap-1.5">
              <div class="w-1.5 h-1.5 rounded-full bg-indigo-600" />
              <span class="text-[10px] text-gray-500">{{ t('athlete_profile_sleep_deep') }}</span>
            </div>
            <div class="flex items-center gap-1.5">
              <div class="w-1.5 h-1.5 rounded-full bg-purple-500" />
              <span class="text-[10px] text-gray-500">REM</span>
            </div>
            <div class="flex items-center gap-1.5">
              <div class="w-1.5 h-1.5 rounded-full bg-blue-400" />
              <span class="text-[10px] text-gray-500">{{ t('athlete_profile_sleep_light') }}</span>
            </div>
            <div v-if="userStore.profile.recentSleepAwake" class="flex items-center gap-1.5">
              <div class="w-1.5 h-1.5 rounded-full bg-rose-400" />
              <span class="text-[10px] text-gray-500">{{ t('athlete_profile_sleep_awake') }}</span>
            </div>
          </div>
        </div>
      </button>

      <!-- Upcoming Events Section -->
      <div v-if="showHydrationSection" :class="profileModuleStaticClass">
        <DashboardHydrationQuickCard
          :nutrition="todayNutrition"
          :date="todayNutritionDate"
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
            <p
              class="text-[10px] font-bold text-cyan-600 dark:text-cyan-400 uppercase tracking-widest"
            >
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
            icon="i-heroicons-arrow-right"
          />
        </div>

        <div class="space-y-2">
          <NuxtLink
            v-for="event in upcomingEvents"
            :key="event.id"
            :to="`/events/${event.id}`"
            class="group flex items-center gap-3 rounded-lg p-2 hover:bg-white/70 dark:hover:bg-gray-700/40 transition-colors"
          >
            <div
              class="flex flex-col items-center justify-center w-10 h-10 rounded-lg bg-white dark:bg-gray-900 border border-gray-100 dark:border-gray-700 text-gray-600 dark:text-gray-400 shrink-0"
            >
              <span class="text-[10px] font-bold uppercase leading-none">{{
                formatLocalizedDate(event.date, { month: 'short', timeZone: timezone })
              }}</span>
              <span class="text-sm font-bold">{{ formatDate(event.date, 'd') }}</span>
            </div>

            <div class="min-w-0 flex-1">
              <p class="text-sm font-bold text-gray-900 dark:text-white truncate">
                {{ event.title }}
              </p>
              <p class="text-xs text-gray-500 dark:text-gray-400">
                {{ formatEventMeta(event) }}
              </p>
            </div>

            <span class="text-xs font-bold text-cyan-700 dark:text-cyan-300 shrink-0">
              {{ formatDaysUntilEvent(event.date) }}
            </span>
            <UIcon
              name="i-heroicons-chevron-right"
              class="w-4 h-4 text-gray-300 group-hover:text-primary transition-colors"
            />
          </NuxtLink>
        </div>
      </div>
    </div>

    <DashboardAthleteProfileSettingsModal v-model:open="showSettingsModal" />
  </UCard>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { countries } from '~/utils/countries'
  import { formatHeight, LBS_TO_KG } from '~/utils/metrics'
  import { normalizeStressScore } from '~/utils/wellness'

  const { t } = useTranslate('dashboard')
  const userStore = useUserStore()

  const profileModuleClass =
    'group block w-full text-left px-4 py-4 sm:p-4 border-b border-gray-200 dark:border-gray-800 sm:border-b-0 last:border-b-0 sm:rounded-xl sm:bg-gray-50 sm:dark:bg-gray-800/50 sm:ring-1 sm:ring-inset sm:ring-gray-200 sm:dark:ring-gray-700 sm:hover:ring-primary-500/50 transition-all duration-200'

  const profileModuleStaticClass =
    'w-full px-4 py-4 sm:p-4 border-b border-gray-200 dark:border-gray-800 sm:border-b-0 last:border-b-0 sm:rounded-xl sm:bg-gray-50 sm:dark:bg-gray-800/50 sm:ring-1 sm:ring-inset sm:ring-gray-200 sm:dark:ring-gray-700'
  const integrationStore = useIntegrationStore()
  const { formatDate, formatDateUTC, getUserLocalDate, timezone } = useFormat()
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

  defineEmits(['open-wellness', 'open-training-load'])

  const showSettingsModal = ref(false)

  const defaultSettings = {
    profileInfo: {
      metrics: [
        { key: 'maxHr', label: 'Max HR', visible: true },
        { key: 'restingHr', label: 'Resting HR', visible: true },
        { key: 'lthr', label: 'LTHR', visible: true },
        { key: 'age', label: 'Age', visible: true },
        { key: 'height', label: 'Height', visible: true }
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
        { key: 'ftp', label: 'Default FTP', visible: true },
        { key: 'rideFtp', label: 'Ride FTP', visible: false },
        { key: 'runFtp', label: 'Run FTP', visible: false },
        { key: 'swimFtp', label: 'Swim FTP', visible: false },
        { key: 'skiFtp', label: 'Ski FTP', visible: false },
        { key: 'weight', label: 'Weight', visible: true },
        { key: 'wKg', label: 'Default W/kg', visible: true },
        { key: 'wPrime', label: "W' (W-Prime)", visible: false },
        { key: 'thresholdPace', label: 'Threshold Pace', visible: false }
      ]
    },
    wellness: {
      metrics: [
        { key: 'sleep', label: 'Sleep', visible: true },
        { key: 'hrv', label: 'HRV', visible: true },
        { key: 'rhr', label: 'RHR', visible: true },
        { key: 'bodyFat', label: 'Body Fat %', visible: true },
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
      enabled: true
    },
    upcomingEvents: {
      enabled: true
    }
  }

  const settings = computed(() => {
    const userSettings = userStore.user?.dashboardSettings?.athleteProfile
    if (userSettings) {
      return { ...defaultSettings, ...userSettings }
    }
    return defaultSettings
  })

  type MetricSectionKey = 'profileInfo' | 'trainingLoad' | 'corePerformance' | 'wellness'

  const getVisibleMetrics = (sectionKey: MetricSectionKey) => {
    return (settings.value[sectionKey]?.metrics || defaultSettings[sectionKey].metrics).filter(
      (m: any) => m.visible
    )
  }

  const showUpcomingEventsSection = computed(() => {
    return (settings.value.upcomingEvents?.enabled ?? true) && upcomingEvents.value.length > 0
  })
  const showHydrationSection = computed(() => {
    return (settings.value.hydration?.enabled ?? true) && nutritionEnabled.value
  })

  const metricConfigs = computed<Record<string, any>>(() => ({
    // Profile Info
    maxHr: {
      icon: 'i-heroicons-heart-solid',
      iconColor: 'text-rose-500',
      label: t.value('athlete_profile_max_hr')
    },
    restingHr: {
      icon: 'i-heroicons-heart',
      iconColor: 'text-rose-500',
      label: t.value('athlete_profile_resting_hr')
    },
    lthr: {
      icon: 'i-heroicons-fire',
      iconColor: 'text-rose-500',
      label: 'LTHR'
    },
    age: {
      icon: 'i-heroicons-calendar',
      iconColor: 'text-rose-500',
      label: t.value('athlete_profile_age')
    },
    height: {
      icon: 'i-heroicons-arrows-up-down',
      iconColor: 'text-rose-500',
      label: t.value('athlete_profile_height')
    },
    // Training Load
    ctl: {
      icon: 'i-heroicons-presentation-chart-line',
      iconColor: 'text-purple-500',
      label: 'CTL',
      sublabel: t.value('athlete_profile_sub_fitness')
    },
    atl: {
      icon: 'i-heroicons-bolt',
      iconColor: 'text-purple-500',
      label: 'ATL',
      sublabel: t.value('athlete_profile_sub_fatigue')
    },
    tsb: {
      icon: 'i-heroicons-chart-bar',
      iconColor: '', // Handled by dynamic logic
      label: 'TSB',
      sublabel: t.value('athlete_profile_sub_form')
    },
    // Core Performance
    ftp: {
      icon: 'i-heroicons-bolt-solid',
      iconColor: 'text-amber-500',
      label: t.value('athlete_profile_default_ftp')
    },
    rideFtp: {
      icon: 'i-lucide-bike',
      iconColor: 'text-amber-500',
      label: t.value('athlete_profile_ride_ftp')
    },
    runFtp: {
      icon: 'i-lucide-person-standing',
      iconColor: 'text-amber-500',
      label: t.value('athlete_profile_run_ftp')
    },
    swimFtp: {
      icon: 'i-lucide-waves',
      iconColor: 'text-amber-500',
      label: t.value('athlete_profile_swim_ftp')
    },
    skiFtp: {
      icon: 'i-lucide-trees',
      iconColor: 'text-amber-500',
      label: t.value('athlete_profile_ski_ftp')
    },
    weight: {
      icon: 'i-heroicons-scale',
      iconColor: 'text-amber-500',
      label: t.value('athlete_profile_weight')
    },
    wKg: {
      icon: 'i-heroicons-chart-bar-square',
      iconColor: 'text-amber-500',
      label: t.value('athlete_profile_default_wkg')
    },
    wPrime: {
      icon: 'i-heroicons-battery-100',
      iconColor: 'text-amber-500',
      label: "W'"
    },
    thresholdPace: {
      icon: 'i-lucide-activity',
      iconColor: 'text-amber-500',
      label: t.value('athlete_profile_pace')
    },
    // Wellness
    sleep: {
      icon: 'i-heroicons-moon',
      iconColor: 'text-indigo-500',
      label: t.value('athlete_profile_short_sleep')
    },
    hrv: {
      icon: 'i-heroicons-heart',
      iconColor: 'text-indigo-500',
      label: 'HRV'
    },
    rhr: {
      icon: 'i-heroicons-heart',
      iconColor: 'text-indigo-500',
      label: 'RHR'
    },
    bodyFat: {
      icon: 'i-heroicons-scale',
      iconColor: 'text-indigo-500',
      label: t.value('athlete_profile_short_body_fat')
    },
    recovery: {
      icon: 'i-heroicons-bolt',
      iconColor: 'text-indigo-500',
      label: t.value('athlete_profile_short_recovery')
    },
    readiness: {
      icon: 'i-lucide-activity',
      iconColor: 'text-indigo-500',
      label: t.value('athlete_profile_short_readiness')
    },
    fatigue: {
      icon: 'i-lucide-frown',
      iconColor: 'text-indigo-500',
      label: t.value('athlete_profile_short_fatigue')
    },
    stress: {
      icon: 'i-heroicons-cloud',
      iconColor: 'text-indigo-500',
      label: t.value('athlete_profile_short_stress')
    },
    mood: {
      icon: 'i-lucide-smile',
      iconColor: 'text-indigo-500',
      label: t.value('athlete_profile_short_mood')
    },
    spO2: {
      icon: 'i-lucide-activity',
      iconColor: 'text-indigo-500',
      label: 'SPO2'
    },
    bloodPressure: {
      icon: 'i-heroicons-heart-solid',
      iconColor: 'text-indigo-500',
      label: t.value('athlete_profile_short_blood_pressure')
    },
    respiration: {
      icon: 'i-lucide-wind',
      iconColor: 'text-indigo-500',
      label: t.value('athlete_profile_short_respiration')
    },
    skinTemp: {
      icon: 'i-lucide-thermometer',
      iconColor: 'text-indigo-500',
      label: t.value('athlete_profile_short_temp')
    },
    vo2max: {
      icon: 'i-heroicons-chart-pie',
      iconColor: 'text-indigo-500',
      label: t.value('athlete_profile_short_vo2max')
    }
  }))

  const pmcData = ref<any>(null)
  const pmcLoading = ref(false)
  const ftpHistory = ref<any[]>([])
  const wellnessHistory = ref<any[]>([])
  const weightHistory = ref<any[]>([])
  const upcomingEvents = ref<any[]>([])
  const todayNutrition = ref<any>(null)
  const loadingNutrition = ref(false)
  const nutritionEnabled = computed(
    () =>
      userStore.profile?.nutritionTrackingEnabled !== false &&
      userStore.user?.nutritionTrackingEnabled !== false
  )
  const todayNutritionDate = computed(() => formatDateUTC(getUserLocalDate(), 'yyyy-MM-dd'))

  const wKgHistory = computed(() => {
    if (!ftpHistory.value.length || !weightHistory.value.length) return []

    return weightHistory.value
      .map((w) => {
        const date = new Date(w.date)
        const f = ftpHistory.value
          .filter((entry) => new Date(entry.date) <= date)
          .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())[0]

        const ftp = f ? f.ftp : ftpHistory.value[0]?.ftp || 0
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

  async function fetchHistoryData() {
    // Attempt to fetch even if not connected, as some data might exist
    pmcLoading.value = true
    try {
      const today = getUserLocalDate()
      const start = new Date(today)
      start.setDate(today.getDate() - 7)

      const startDate = start.toISOString().split('T')[0]
      const endDate = today.toISOString().split('T')[0]

      const [pmc, ftp, wellness, weight, events] = await Promise.all([
        ($fetch as any)('/api/performance/pmc', {
          query: { days: 7, displayMode: trainingLoadDisplayMode.value }
        }).catch(() => null),
        integrationStore.intervalsConnected
          ? ($fetch as any)('/api/performance/ftp-evolution')
          : Promise.resolve([]),
        ($fetch as any)(`/api/wellness/trend?startDate=${startDate}&endDate=${endDate}`).catch(
          () => []
        ),
        ($fetch as any)('/api/performance/weight-evolution').catch(() => []),
        ($fetch as any)('/api/events').catch(() => [])
      ])

      pmcData.value = pmc
      ftpHistory.value = (ftp as any)?.data || []
      wellnessHistory.value = Array.isArray(wellness) ? wellness : []
      weightHistory.value = (weight as any)?.data || []
      upcomingEvents.value = (Array.isArray(events) ? events : [])
        .filter((event: any) => {
          const eventDate = new Date(event?.date)
          if (Number.isNaN(eventDate.getTime())) return false
          const today = getUserLocalDate()
          today.setHours(0, 0, 0, 0)
          return eventDate.getTime() >= today.getTime()
        })
        .slice(0, 3)
    } catch (e) {
      console.error('Failed to load history data', e)
    } finally {
      pmcLoading.value = false
    }
  }

  async function fetchTodayNutrition() {
    if (!nutritionEnabled.value) {
      todayNutrition.value = null
      loadingNutrition.value = false
      return
    }

    loadingNutrition.value = true
    try {
      todayNutrition.value = await ($fetch as any)(`/api/nutrition/${todayNutritionDate.value}`)
    } catch (error: any) {
      if (error?.statusCode !== 404) {
        console.error('Failed to load athlete profile hydration data:', error)
      }
      todayNutrition.value = null
    } finally {
      loadingNutrition.value = false
    }
  }

  watch(trainingLoadDisplayMode, () => {
    fetchHistoryData()
  })

  function getTSBTextColor(tsb: number | undefined) {
    const val = tsb ?? 0
    if (val >= 5) return 'text-green-600 dark:text-green-400'
    if (val < -30) return 'text-red-600 dark:text-red-400'
    if (val < -10) return 'text-orange-600 dark:text-orange-400'
    return 'text-gray-900 dark:text-white'
  }

  function getTSBIconColor(tsb: number | undefined) {
    const val = tsb ?? 0
    if (val >= 5) return 'text-green-500'
    if (val < -30) return 'text-red-500'
    if (val < -10) return 'text-orange-500'
    return 'text-gray-400'
  }

  function getValueForKey(key: string) {
    if (!userStore.profile) return null
    if (key === 'sleep') return userStore.profile.recentSleep
    if (key === 'hrv') return userStore.profile.recentHRV
    if (key === 'rhr') return userStore.profile.restingHr
    if (key === 'bodyFat') return userStore.profile.recentBodyFat
    if (key === 'recovery') return userStore.profile.recentRecoveryScore
    if (key === 'readiness') return userStore.profile.recentReadiness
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

  function getHistoryForKey(key: string) {
    if (!wellnessHistory.value.length) return []
    if (key === 'sleep')
      return wellnessHistory.value.map((d: any) => d.sleepHours).filter((v: any) => v != null)
    if (key === 'hrv')
      return wellnessHistory.value.map((d: any) => d.hrv).filter((v: any) => v != null)
    if (key === 'rhr')
      return wellnessHistory.value.map((d: any) => d.restingHr).filter((v: any) => v != null)
    if (key === 'bodyFat')
      return wellnessHistory.value.map((d: any) => d.bodyFat).filter((v: any) => v != null)
    if (key === 'recovery')
      return wellnessHistory.value.map((d: any) => d.recoveryScore).filter((v: any) => v != null)
    if (key === 'readiness')
      return wellnessHistory.value.map((d: any) => d.readiness).filter((v: any) => v != null)
    if (key === 'fatigue')
      return wellnessHistory.value.map((d: any) => d.fatigue).filter((v: any) => v != null)
    if (key === 'stress')
      return wellnessHistory.value
        .map((d: any) => normalizeStressScore(d.stress))
        .filter((v: any) => v != null)
    if (key === 'mood')
      return wellnessHistory.value.map((d: any) => d.mood).filter((v: any) => v != null)
    if (key === 'spO2')
      return wellnessHistory.value.map((d: any) => d.spO2).filter((v: any) => v != null)
    if (key === 'bloodPressure')
      return wellnessHistory.value.map((d: any) => d.systolic).filter((v: any) => v != null)
    if (key === 'respiration')
      return wellnessHistory.value.map((d: any) => d.respiration).filter((v: any) => v != null)
    if (key === 'skinTemp')
      return wellnessHistory.value.map((d: any) => d.skinTemp).filter((v: any) => v != null)
    if (key === 'vo2max')
      return wellnessHistory.value.map((d: any) => d.vo2max).filter((v: any) => v != null)
    return []
  }

  onMounted(() => {
    fetchHistoryData()
    fetchTodayNutrition()
  })

  watch(
    () => [integrationStore.intervalsConnected, integrationStore.whoopConnected],
    () => {
      fetchHistoryData()
      fetchTodayNutrition()
    }
  )

  function formatWellnessDate(dateStr: string): string {
    const date = new Date(dateStr)
    const today = getUserLocalDate()
    const yesterday = new Date(today)
    yesterday.setDate(yesterday.getDate() - 1)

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
    return (
      formatDateUTC(new Date(dateStr), 'yyyy-MM-dd') ===
      formatDateUTC(getUserLocalDate(), 'yyyy-MM-dd')
    )
  }

  function formatDaysUntilEvent(dateStr: string): string {
    const eventDate = new Date(dateStr)
    if (Number.isNaN(eventDate.getTime())) return ''

    const today = getUserLocalDate()
    today.setHours(0, 0, 0, 0)
    eventDate.setHours(0, 0, 0, 0)

    const dayDiff = Math.ceil((eventDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24))
    if (dayDiff <= 0) return t.value('athlete_profile_date_today_title')
    return t.value('athlete_profile_days_until', { count: dayDiff })
  }

  function formatEventMeta(event: any): string {
    const type = event?.subType || event?.type || t.value('athlete_profile_event')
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
