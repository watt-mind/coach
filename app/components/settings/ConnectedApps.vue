<template>
  <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
    <UAlert
      v-if="coachingStore.isCoachingMode"
      class="md:col-span-2"
      color="warning"
      variant="soft"
      icon="i-ph-warning-bold"
      :title="t('apps_coaching_mode')"
    />
    <!-- Intervals.icu -->
    <UCard :ui="{ body: 'flex flex-wrap items-center gap-x-4 gap-y-3 h-full p-4 sm:p-4' }">
      <div class="flex min-w-0 flex-1 basis-52 items-center gap-3">
        <div
          class="w-12 h-12 bg-white rounded-lg flex items-center justify-center shrink-0 overflow-hidden ring-1 ring-default"
        >
          <img
            src="/images/logos/intervals.png"
            :alt="t('apps_logo_alt', { provider: 'Intervals.icu' })"
            class="w-full h-full object-cover"
          />
        </div>
        <div>
          <h2 class="text-base font-semibold text-highlighted">Intervals.icu</h2>
          <p class="text-sm text-muted">{{ t('apps_card_intervals_desc') }}</p>
        </div>
      </div>

      <div class="flex ml-auto shrink-0 items-center justify-end gap-2">
        <div v-if="!intervalsConnected" class="flex flex-col items-end gap-1">
          <UButton
            color="neutral"
            variant="outline"
            :disabled="coachingStore.isCoachingMode"
            @click="
              () => {
                trackIntegrationConnectStart('intervals')
                intervalsOauthEnabled
                  ? connectAccount('intervals')
                  : navigateTo('/connect-intervals')
              }
            "
          >
            {{ t('apps_button_connect') }}
          </UButton>
          <UButton
            v-if="intervalsOauthEnabled"
            color="neutral"
            variant="link"
            size="xs"
            :padded="false"
            :disabled="coachingStore.isCoachingMode"
            @click="
              () => {
                trackIntegrationConnectStart('intervals')
                navigateTo('/connect-intervals')
              }
            "
          >
            {{ t('apps_button_connect_manual') }}
          </UButton>
        </div>
        <div v-else class="flex items-center gap-2">
          <UButton
            color="primary"
            variant="solid"
            size="sm"
            class="font-semibold"
            icon="i-ph-arrows-clockwise-bold"
            :loading="syncingProviders.has('intervals')"
            @click="
              () => {
                void $emit('sync', 'intervals')
              }
            "
          >
            {{ t('apps_button_sync_now') }}
          </UButton>

          <UDropdownMenu :items="intervalsActions">
            <UButton
              :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
              color="neutral"
              variant="outline"
              size="sm"
              icon="i-ph-dots-three-bold"
            />
          </UDropdownMenu>
        </div>
      </div>
    </UCard>

    <!-- WHOOP -->
    <UCard :ui="{ body: 'flex flex-wrap items-center gap-x-4 gap-y-3 h-full p-4 sm:p-4' }">
      <div class="flex min-w-0 flex-1 basis-52 items-center gap-3">
        <div
          class="w-12 h-12 bg-white rounded-lg flex items-center justify-center shrink-0 overflow-hidden ring-1 ring-default"
        >
          <img
            src="/images/logos/whoop_square.svg"
            :alt="t('apps_logo_alt', { provider: 'WHOOP' })"
            class="w-full h-full object-cover"
          />
        </div>
        <div>
          <h2 class="text-base font-semibold text-highlighted">WHOOP</h2>
          <p class="text-sm text-muted">{{ t('apps_card_whoop_desc') }}</p>
        </div>
      </div>

      <div class="ml-auto flex shrink-0 flex-col gap-2">
        <div class="flex items-center justify-end gap-2">
          <div v-if="!whoopConnected">
            <UTooltip
              :text="
                isWhoopDisabled ? t('apps_integration_unavailable', { provider: 'WHOOP' }) : ''
              "
              :content="{ side: 'top' }"
            >
              <UButton
                color="neutral"
                variant="outline"
                :disabled="isWhoopDisabled || coachingStore.isCoachingMode"
                @click="
                  () => {
                    if (isWhoopDisabled) return
                    trackIntegrationConnectStart('whoop')
                    navigateTo('/connect-whoop')
                  }
                "
              >
                {{ isWhoopDisabled ? t('apps_status_unavailable') : t('apps_button_connect') }}
              </UButton>
            </UTooltip>
          </div>
          <div v-else class="flex items-center gap-2">
            <UButton
              color="primary"
              variant="solid"
              size="sm"
              class="font-semibold"
              icon="i-ph-arrows-clockwise-bold"
              :loading="syncingProviders.has('whoop')"
              @click="
                () => {
                  void $emit('sync', 'whoop')
                }
              "
            >
              {{ t('apps_button_sync_now') }}
            </UButton>
            <UDropdownMenu :items="whoopActions">
              <UButton
                :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
                color="neutral"
                variant="outline"
                size="sm"
                icon="i-ph-dots-three-bold"
              />
            </UDropdownMenu>
          </div>
        </div>
      </div>
    </UCard>

    <!-- Oura -->
    <UCard :ui="{ body: 'flex flex-wrap items-center gap-x-4 gap-y-3 h-full p-4 sm:p-4' }">
      <div class="flex min-w-0 flex-1 basis-52 items-center gap-3">
        <div
          class="w-12 h-12 bg-white rounded-lg flex items-center justify-center shrink-0 overflow-hidden ring-1 ring-default"
        >
          <img
            src="/images/logos/oura.svg"
            :alt="t('apps_logo_alt', { provider: 'Oura' })"
            class="w-full h-full object-cover"
          />
        </div>
        <div>
          <h2 class="text-base font-semibold text-highlighted">Oura</h2>
          <p class="text-sm text-muted">{{ t('apps_card_oura_desc') }}</p>
        </div>
      </div>

      <div class="ml-auto flex shrink-0 flex-col gap-2">
        <div class="flex items-center justify-end gap-2">
          <div v-if="!ouraConnected">
            <UButton
              color="neutral"
              variant="outline"
              :disabled="coachingStore.isCoachingMode"
              @click="
                () => {
                  trackIntegrationConnectStart('oura')
                  navigateTo('/connect-oura')
                }
              "
            >
              {{ t('apps_button_connect') }}
            </UButton>
          </div>
          <div v-else class="flex items-center gap-2">
            <UButton
              color="primary"
              variant="solid"
              size="sm"
              class="font-semibold"
              icon="i-ph-arrows-clockwise-bold"
              :loading="syncingProviders.has('oura')"
              @click="
                () => {
                  void $emit('sync', 'oura')
                }
              "
            >
              {{ t('apps_button_sync_now') }}
            </UButton>
            <UDropdownMenu :items="ouraActions">
              <UButton
                :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
                color="neutral"
                variant="outline"
                size="sm"
                icon="i-ph-dots-three-bold"
              />
            </UDropdownMenu>
          </div>
        </div>
      </div>
    </UCard>

    <!-- Withings -->
    <UCard :ui="{ body: 'flex flex-wrap items-center gap-x-4 gap-y-3 h-full p-4 sm:p-4' }">
      <div class="flex min-w-0 flex-1 basis-52 items-center gap-3">
        <div
          class="w-12 h-12 bg-white rounded-lg flex items-center justify-center shrink-0 overflow-hidden ring-1 ring-default"
        >
          <img
            src="/images/logos/withings.png"
            :alt="t('apps_logo_alt', { provider: 'Withings' })"
            class="w-8 h-8 object-contain"
          />
        </div>
        <div>
          <h2 class="text-base font-semibold text-highlighted">Withings</h2>
          <p class="text-sm text-muted">{{ t('apps_card_withings_desc') }}</p>
        </div>
      </div>

      <div class="flex ml-auto shrink-0 items-center justify-end gap-2">
        <div v-if="!withingsConnected">
          <UButton
            color="neutral"
            variant="outline"
            :disabled="coachingStore.isCoachingMode"
            @click="
              () => {
                trackIntegrationConnectStart('withings')
                navigateTo('/connect-withings')
              }
            "
          >
            {{ t('apps_button_connect') }}
          </UButton>
        </div>
        <div v-else class="flex items-center gap-2">
          <UButton
            color="primary"
            variant="solid"
            size="sm"
            class="font-semibold"
            icon="i-ph-arrows-clockwise-bold"
            :loading="syncingProviders.has('withings')"
            @click="
              () => {
                void $emit('sync', 'withings')
              }
            "
          >
            {{ t('apps_button_sync_now') }}
          </UButton>
          <UDropdownMenu :items="withingsActions">
            <UButton
              :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
              color="neutral"
              variant="outline"
              size="sm"
              icon="i-ph-dots-three-bold"
            />
          </UDropdownMenu>
        </div>
      </div>
    </UCard>

    <!-- Yazio -->
    <UCard :ui="{ body: 'flex flex-wrap items-center gap-x-4 gap-y-3 h-full p-4 sm:p-4' }">
      <div class="flex min-w-0 flex-1 basis-52 items-center gap-3">
        <div
          class="w-12 h-12 bg-white rounded-lg flex items-center justify-center shrink-0 overflow-hidden ring-1 ring-default"
        >
          <img
            src="/images/logos/yazio_square.webp"
            :alt="t('apps_logo_alt', { provider: 'Yazio' })"
            class="w-full h-full object-cover"
          />
        </div>
        <div>
          <h2 class="text-base font-semibold text-highlighted">Yazio</h2>
          <p class="text-sm text-muted">{{ t('apps_card_yazio_desc') }}</p>
        </div>
      </div>

      <div class="flex ml-auto shrink-0 items-center justify-end gap-2">
        <div v-if="!yazioConnected">
          <UButton
            color="neutral"
            variant="outline"
            :disabled="coachingStore.isCoachingMode"
            @click="
              () => {
                trackIntegrationConnectStart('yazio')
                navigateTo('/connect-yazio')
              }
            "
          >
            {{ t('apps_button_connect') }}
          </UButton>
        </div>
        <div v-else class="flex items-center gap-2">
          <UButton
            color="primary"
            variant="solid"
            size="sm"
            class="font-semibold"
            icon="i-ph-arrows-clockwise-bold"
            :loading="syncingProviders.has('yazio')"
            @click="
              () => {
                void $emit('sync', 'yazio')
              }
            "
          >
            {{ t('apps_button_sync_now') }}
          </UButton>
          <UDropdownMenu :items="yazioActions">
            <UButton
              :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
              color="neutral"
              variant="outline"
              size="sm"
              icon="i-ph-dots-three-bold"
            />
          </UDropdownMenu>
        </div>
      </div>
    </UCard>

    <!-- Fitbit -->
    <UCard :ui="{ body: 'flex flex-wrap items-center gap-x-4 gap-y-3 h-full p-4 sm:p-4' }">
      <div class="flex min-w-0 flex-1 basis-52 items-center gap-3">
        <div
          class="w-12 h-12 bg-white rounded-lg flex items-center justify-center shrink-0 overflow-hidden ring-1 ring-default"
        >
          <img
            src="/images/logos/fitbit_square.png"
            :alt="t('apps_logo_alt', { provider: 'Fitbit' })"
            class="w-full h-full object-cover"
          />
        </div>
        <div>
          <h2 class="text-base font-semibold text-highlighted">Fitbit</h2>
          <p class="text-sm text-muted">{{ t('apps_card_fitbit_desc') }}</p>
        </div>
      </div>

      <div class="flex ml-auto shrink-0 items-center justify-end gap-2">
        <div v-if="!fitbitConnected">
          <UButton
            color="neutral"
            variant="outline"
            :disabled="coachingStore.isCoachingMode"
            @click="
              () => {
                trackIntegrationConnectStart('fitbit')
                navigateTo('/connect-fitbit')
              }
            "
          >
            {{ t('apps_button_connect') }}
          </UButton>
        </div>
        <div v-else class="flex items-center gap-2">
          <UButton
            color="primary"
            variant="solid"
            size="sm"
            class="font-semibold"
            icon="i-ph-arrows-clockwise-bold"
            :loading="syncingProviders.has('fitbit')"
            @click="
              () => {
                void $emit('sync', 'fitbit')
              }
            "
          >
            {{ t('apps_button_sync_now') }}
          </UButton>
          <UDropdownMenu :items="fitbitActions">
            <UButton
              :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
              color="neutral"
              variant="outline"
              size="sm"
              icon="i-ph-dots-three-bold"
            />
          </UDropdownMenu>
        </div>
      </div>
    </UCard>

    <!-- Hevy -->
    <UCard :ui="{ body: 'flex flex-wrap items-center gap-x-4 gap-y-3 h-full p-4 sm:p-4' }">
      <div class="flex min-w-0 flex-1 basis-52 items-center gap-3">
        <div
          class="w-12 h-12 bg-white rounded-lg flex items-center justify-center shrink-0 overflow-hidden ring-1 ring-default"
        >
          <img
            src="/images/logos/hevy-icon.png"
            :alt="t('apps_logo_alt', { provider: 'Hevy' })"
            class="w-8 h-8 object-contain"
          />
        </div>
        <div>
          <h2 class="text-base font-semibold text-highlighted">Hevy</h2>
          <p class="text-sm text-muted">{{ t('apps_card_hevy_desc') }}</p>
        </div>
      </div>

      <div class="flex ml-auto shrink-0 items-center justify-end gap-2">
        <div v-if="!hevyConnected">
          <UButton
            color="neutral"
            variant="outline"
            :disabled="coachingStore.isCoachingMode"
            @click="
              () => {
                trackIntegrationConnectStart('hevy')
                navigateTo('/connect-hevy')
              }
            "
          >
            {{ t('apps_button_connect') }}
          </UButton>
        </div>
        <div v-else class="flex items-center gap-2">
          <UButton
            color="primary"
            variant="solid"
            size="sm"
            class="font-semibold"
            icon="i-ph-arrows-clockwise-bold"
            :loading="syncingProviders.has('hevy')"
            @click="
              () => {
                void $emit('sync', 'hevy')
              }
            "
          >
            {{ t('apps_button_sync_now') }}
          </UButton>
          <UDropdownMenu :items="hevyActions">
            <UButton
              :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
              color="neutral"
              variant="outline"
              size="sm"
              icon="i-ph-dots-three-bold"
            />
          </UDropdownMenu>
        </div>
      </div>
    </UCard>

    <!-- Liftosaur -->
    <UCard :ui="{ body: 'flex flex-wrap items-center gap-x-4 gap-y-3 h-full p-4 sm:p-4' }">
      <div class="flex min-w-0 flex-1 basis-52 items-center gap-3">
        <div class="w-12 h-12 flex items-center justify-center shrink-0 overflow-hidden rounded-lg">
          <img
            src="/images/logos/liftosaur.svg"
            :alt="t('apps_logo_alt', { provider: 'Liftosaur' })"
            class="w-full h-full object-cover"
          />
        </div>
        <div>
          <h2 class="text-base font-semibold text-highlighted">Liftosaur</h2>
          <p class="text-sm text-muted">{{ t('apps_card_liftosaur_desc') }}</p>
        </div>
      </div>

      <div class="flex ml-auto shrink-0 items-center justify-end gap-2">
        <div v-if="!liftosaurConnected">
          <UButton
            color="neutral"
            variant="outline"
            :disabled="coachingStore.isCoachingMode"
            @click="
              () => {
                trackIntegrationConnectStart('liftosaur')
                navigateTo('/connect-liftosaur')
              }
            "
          >
            {{ t('apps_button_connect') }}
          </UButton>
        </div>
        <div v-else class="flex items-center gap-2">
          <UButton
            color="primary"
            variant="solid"
            size="sm"
            class="font-semibold"
            icon="i-ph-arrows-clockwise-bold"
            :loading="syncingProviders.has('liftosaur')"
            @click="
              () => {
                void $emit('sync', 'liftosaur')
              }
            "
          >
            {{ t('apps_button_sync_now') }}
          </UButton>
          <UDropdownMenu :items="liftosaurActions">
            <UButton
              :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
              color="neutral"
              variant="outline"
              size="sm"
              icon="i-ph-dots-three-bold"
            />
          </UDropdownMenu>
        </div>
      </div>
    </UCard>

    <!-- Garmin -->
    <UCard :ui="{ body: 'flex flex-wrap items-center gap-x-4 gap-y-3 h-full p-4 sm:p-4' }">
      <div class="flex min-w-0 flex-1 basis-52 items-center gap-3">
        <div class="w-12 h-12 flex items-center justify-center shrink-0 overflow-hidden">
          <img
            src="/images/logos/Garmin_Connect_app_1024x1024.png"
            :alt="t('apps_logo_alt', { provider: 'Garmin' })"
            class="w-full h-full object-cover"
          />
        </div>
        <div>
          <h2 class="text-base font-semibold text-highlighted">Garmin</h2>
          <p class="text-sm text-muted">
            {{ t('apps_card_garmin_desc') }}
          </p>
        </div>
      </div>

      <UAlert
        v-if="garminConnected && garminErrorMessage === GARMIN_HISTORY_NOT_SHARED_MESSAGE"
        color="warning"
        variant="subtle"
        icon="i-ph-warning-bold"
        :description="garminErrorMessage"
      />

      <div class="flex ml-auto shrink-0 items-center justify-end gap-2">
        <div v-if="!garminConnected">
          <UButton
            color="neutral"
            variant="outline"
            :disabled="coachingStore.isCoachingMode"
            @click="
              () => {
                trackIntegrationConnectStart('garmin')
                navigateTo('/api/integrations/garmin/authorize', { external: true })
              }
            "
          >
            {{ t('apps_button_connect') }}
          </UButton>
        </div>
        <div v-else class="flex items-center gap-2">
          <UButton
            color="primary"
            variant="solid"
            size="sm"
            class="font-semibold"
            icon="i-ph-arrows-clockwise-bold"
            :loading="syncingProviders.has('garmin')"
            @click="
              () => {
                void $emit('sync', 'garmin')
              }
            "
          >
            {{ t('apps_button_sync_now') }}
          </UButton>
          <UDropdownMenu :items="garminActions">
            <UButton
              :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
              color="neutral"
              variant="outline"
              size="sm"
              icon="i-ph-dots-three-bold"
            />
          </UDropdownMenu>
        </div>
      </div>
    </UCard>

    <!-- Wahoo -->
    <UCard :ui="{ body: 'flex flex-wrap items-center gap-x-4 gap-y-3 h-full p-4 sm:p-4' }">
      <div class="flex min-w-0 flex-1 basis-52 items-center gap-3">
        <div
          class="w-12 h-12 bg-white rounded-lg flex items-center justify-center shrink-0 overflow-hidden ring-1 ring-default"
        >
          <img
            src="/images/logos/wahoo_logo_square.jpeg"
            :alt="t('apps_logo_alt', { provider: 'Wahoo' })"
            class="w-full h-full object-cover"
          />
        </div>
        <div>
          <h2 class="text-base font-semibold text-highlighted">Wahoo</h2>
          <p class="text-sm text-muted">{{ t('apps_card_wahoo_desc') }}</p>
        </div>
      </div>

      <div class="flex ml-auto shrink-0 items-center justify-end gap-2">
        <div v-if="!wahooConnected">
          <UButton
            color="neutral"
            variant="outline"
            :disabled="coachingStore.isCoachingMode"
            @click="
              () => {
                trackIntegrationConnectStart('wahoo')
                navigateTo('/api/integrations/wahoo/authorize', { external: true })
              }
            "
          >
            {{ t('apps_button_connect') }}
          </UButton>
        </div>
        <div v-else class="flex items-center gap-2">
          <UButton
            color="primary"
            variant="solid"
            size="sm"
            class="font-semibold"
            icon="i-ph-arrows-clockwise-bold"
            :loading="syncingProviders.has('wahoo')"
            @click="
              () => {
                void $emit('sync', 'wahoo')
              }
            "
          >
            {{ t('apps_button_sync_now') }}
          </UButton>
          <UDropdownMenu :items="wahooActions">
            <UButton
              :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
              color="neutral"
              variant="outline"
              size="sm"
              icon="i-ph-dots-three-bold"
            />
          </UDropdownMenu>
        </div>
      </div>
    </UCard>

    <!-- Polar -->
    <UCard :ui="{ body: 'flex flex-wrap items-center gap-x-4 gap-y-3 h-full p-4 sm:p-4' }">
      <div class="flex min-w-0 flex-1 basis-52 items-center gap-3">
        <div
          class="w-12 h-12 bg-white rounded-lg flex items-center justify-center shrink-0 overflow-hidden ring-1 ring-default"
        >
          <img
            src="/images/logos/polar_logo_square.png"
            :alt="t('apps_logo_alt', { provider: 'Polar' })"
            class="w-8 h-8 object-contain"
          />
        </div>
        <div>
          <h2 class="text-base font-semibold text-highlighted">Polar</h2>
          <p class="text-sm text-muted">{{ t('apps_card_polar_desc') }}</p>
        </div>
      </div>

      <div class="flex ml-auto shrink-0 items-center justify-end gap-2">
        <div v-if="!polarConnected">
          <UButton
            color="neutral"
            variant="outline"
            :disabled="coachingStore.isCoachingMode"
            @click="
              () => {
                trackIntegrationConnectStart('polar')
                navigateTo('/api/integrations/polar/authorize', { external: true })
              }
            "
          >
            {{ t('apps_button_connect') }}
          </UButton>
        </div>
        <div v-else class="flex items-center gap-2">
          <UButton
            color="primary"
            variant="solid"
            size="sm"
            class="font-semibold"
            icon="i-ph-arrows-clockwise-bold"
            :loading="syncingProviders.has('polar')"
            @click="
              () => {
                void $emit('sync', 'polar')
              }
            "
          >
            {{ t('apps_button_sync_now') }}
          </UButton>
          <UDropdownMenu :items="polarActions">
            <UButton
              :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
              color="neutral"
              variant="outline"
              size="sm"
              icon="i-ph-dots-three-bold"
            />
          </UDropdownMenu>
        </div>
      </div>
    </UCard>

    <!-- Strava -->
    <UCard :ui="{ body: 'flex flex-wrap items-center gap-x-4 gap-y-3 h-full p-4 sm:p-4' }">
      <div class="flex min-w-0 flex-1 basis-52 items-center gap-3">
        <div
          class="w-12 h-12 bg-white rounded-lg flex items-center justify-center shrink-0 overflow-hidden ring-1 ring-default"
        >
          <img
            src="/images/logos/strava.svg"
            :alt="t('apps_logo_alt', { provider: 'Strava' })"
            class="w-full h-full object-cover"
          />
        </div>
        <div>
          <h2 class="text-base font-semibold text-highlighted">Strava</h2>
          <p class="text-sm text-muted">{{ t('apps_card_strava_desc') }}</p>
        </div>
      </div>

      <div class="flex ml-auto shrink-0 items-center justify-end gap-2">
        <div v-if="!stravaConnected">
          <UTooltip
            :text="
              isStravaDisabled ? t('apps_integration_unavailable', { provider: 'Strava' }) : ''
            "
            :content="{ side: 'top' }"
          >
            <UButton
              color="neutral"
              variant="outline"
              :disabled="isStravaDisabled || coachingStore.isCoachingMode"
              @click="
                () => {
                  if (isStravaDisabled) return
                  trackIntegrationConnectStart('strava')
                  connectAccount('strava')
                }
              "
            >
              {{ isStravaDisabled ? t('apps_status_unavailable') : t('apps_button_connect') }}
            </UButton>
          </UTooltip>
        </div>
        <div v-else class="flex items-center gap-2">
          <UButton
            color="primary"
            variant="solid"
            size="sm"
            class="font-semibold"
            icon="i-ph-arrows-clockwise-bold"
            :loading="syncingProviders.has('strava')"
            @click="
              () => {
                void $emit('sync', 'strava')
              }
            "
          >
            {{ t('apps_button_sync_now') }}
          </UButton>
          <UDropdownMenu :items="stravaActions">
            <UButton
              :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
              color="neutral"
              variant="outline"
              size="sm"
              icon="i-ph-dots-three-bold"
            />
          </UDropdownMenu>
        </div>
      </div>
    </UCard>

    <!-- ROUVY -->
    <UCard :ui="{ body: 'flex flex-wrap items-center gap-x-4 gap-y-3 h-full p-4 sm:p-4' }">
      <div class="flex min-w-0 flex-1 basis-52 items-center gap-3">
        <div class="w-12 h-12 flex items-center justify-center shrink-0 overflow-hidden">
          <img
            src="/images/logos/rouvy-symbol-rgb.svg"
            :alt="t('apps_logo_alt', { provider: 'ROUVY' })"
            class="w-full h-full object-contain"
          />
        </div>
        <div>
          <h2 class="text-base font-semibold text-highlighted">ROUVY</h2>
          <p class="text-sm text-muted">{{ t('apps_card_rouvy_desc') }}</p>
        </div>
      </div>

      <div class="flex ml-auto shrink-0 items-center justify-end gap-2">
        <div v-if="!rouvyConnected">
          <UButton
            color="neutral"
            variant="outline"
            :disabled="coachingStore.isCoachingMode"
            @click="
              () => {
                trackIntegrationConnectStart('rouvy')
                navigateTo('/api/integrations/rouvy/authorize', { external: true })
              }
            "
          >
            {{ t('apps_button_connect') }}
          </UButton>
        </div>
        <div v-else class="flex items-center gap-2">
          <UButton
            color="primary"
            variant="solid"
            size="sm"
            class="font-semibold"
            icon="i-ph-arrows-clockwise-bold"
            :loading="syncingProviders.has('rouvy')"
            @click="
              () => {
                void $emit('sync', 'rouvy')
              }
            "
          >
            {{ t('apps_button_sync_now') }}
          </UButton>
          <UDropdownMenu :items="rouvyActions">
            <UButton
              :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
              color="neutral"
              variant="outline"
              size="sm"
              icon="i-ph-dots-three-bold"
            />
          </UDropdownMenu>
        </div>
      </div>
    </UCard>

    <!-- Ultrahuman -->
    <UCard :ui="{ body: 'flex flex-wrap items-center gap-x-4 gap-y-3 h-full p-4 sm:p-4' }">
      <div class="flex min-w-0 flex-1 basis-52 items-center gap-3">
        <div
          class="w-12 h-12 flex items-center justify-center shrink-0 overflow-hidden rounded-lg bg-black p-1.5"
        >
          <img
            src="/images/logos/ultrahuman_logo.png"
            :alt="t('apps_logo_alt', { provider: 'Ultrahuman' })"
            class="w-full h-full object-cover"
          />
        </div>
        <div>
          <h2 class="text-base font-semibold text-highlighted">Ultrahuman</h2>
          <p class="text-sm text-muted">{{ t('apps_card_ultrahuman_desc') }}</p>
        </div>
      </div>

      <div class="ml-auto flex shrink-0 flex-col gap-2">
        <div class="flex items-center justify-end gap-2">
          <div v-if="!ultrahumanConnected">
            <UButton
              color="neutral"
              variant="outline"
              :disabled="coachingStore.isCoachingMode"
              @click="
                () => {
                  trackIntegrationConnectStart('ultrahuman')
                  navigateTo('/api/integrations/ultrahuman/authorize', { external: true })
                }
              "
            >
              {{ t('apps_button_connect') }}
            </UButton>
          </div>
          <div v-else class="flex items-center gap-2">
            <UButton
              color="primary"
              variant="solid"
              size="sm"
              class="font-semibold"
              icon="i-ph-arrows-clockwise-bold"
              :loading="syncingProviders.has('ultrahuman')"
              @click="
                () => {
                  void $emit('sync', 'ultrahuman')
                }
              "
            >
              {{ t('apps_button_sync_now') }}
            </UButton>
            <UDropdownMenu :items="ultrahumanActions">
              <UButton
                :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
                color="neutral"
                variant="outline"
                size="sm"
                icon="i-ph-dots-three-bold"
              />
            </UDropdownMenu>
          </div>
        </div>
      </div>
    </UCard>

    <!-- Telegram -->
    <UCard :ui="{ body: 'flex flex-wrap items-center gap-x-4 gap-y-3 h-full p-4 sm:p-4' }">
      <div class="flex min-w-0 flex-1 basis-52 items-center gap-3">
        <div
          class="w-12 h-12 bg-white rounded-lg flex items-center justify-center shrink-0 overflow-hidden ring-1 ring-default"
        >
          <UIcon name="i-simple-icons-telegram" class="w-8 h-8 text-[#26A5E4]" />
        </div>
        <div>
          <h2 class="text-base font-semibold text-highlighted">Telegram</h2>
          <p class="text-sm text-muted">{{ t('apps_card_telegram_desc') }}</p>
        </div>
      </div>

      <div class="flex ml-auto shrink-0 items-center justify-end gap-2">
        <div v-if="!telegramConnected">
          <UButton
            color="neutral"
            variant="outline"
            icon="i-ph-paper-plane-tilt-bold"
            :disabled="coachingStore.isCoachingMode"
            @click="
              () => {
                trackIntegrationConnectStart('telegram')
                $emit('connect-telegram')
              }
            "
          >
            {{ t('apps_button_connect_bot') }}
          </UButton>
        </div>
        <div v-else class="flex items-center gap-2">
          <UButton
            color="primary"
            variant="solid"
            size="sm"
            class="font-semibold"
            icon="i-ph-check-circle-bold"
          >
            {{ t('apps_status_connected') }}
          </UButton>

          <UDropdownMenu :items="telegramActions">
            <UButton
              :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
              color="neutral"
              variant="outline"
              size="sm"
              icon="i-ph-dots-three-bold"
            />
          </UDropdownMenu>
        </div>
      </div>
    </UCard>

    <UModal
      v-model:open="advancedSyncModalOpen"
      :title="t('apps_advanced_sync_title', { provider: advancedSyncProviderName })"
      :description="t('apps_advanced_sync_desc')"
    >
      <template #body>
        <div class="space-y-4">
          <p>
            {{ t('apps_advanced_sync_body', { provider: advancedSyncProviderName }) }}
          </p>
          <USelectMenu
            v-model="selectedDays"
            :aria-label="t('apps_sync_select_duration')"
            :items="[
              { label: t('apps_sync_last_days', { days: 30 }), value: 30 },
              { label: t('apps_sync_last_days', { days: 90 }), value: 90 },
              { label: t('apps_sync_last_days', { days: 180 }), value: 180 },
              { label: t('apps_sync_last_days', { days: 365 }), value: 365 },
              { label: t('apps_sync_all_time'), value: 3650 }
            ]"
            value-key="value"
            label-key="label"
            :placeholder="t('apps_sync_select_duration')"
          />
        </div>
      </template>

      <template #footer>
        <div class="flex justify-end gap-2">
          <UButton
            color="neutral"
            variant="outline"
            @click="
              () => {
                advancedSyncModalOpen = false
              }
            "
          >
            {{ t('apps_button_cancel') }}
          </UButton>
          <UButton
            color="primary"
            :disabled="!selectedDays"
            @click="
              () => {
                $emit('sync', advancedSyncProvider, selectedDays)
                advancedSyncModalOpen = false
              }
            "
          >
            {{ t('apps_button_sync') }}
          </UButton>
        </div>
      </template>
    </UModal>

    <UModal
      v-model:open="ultrahumanAdvancedSyncModalOpen"
      :title="t('apps_advanced_sync_title', { provider: 'Ultrahuman' })"
      :description="t('apps_advanced_sync_desc')"
    >
      <template #body>
        <div class="space-y-4">
          <p>{{ t('apps_advanced_sync_body', { provider: 'Ultrahuman' }) }}</p>
          <USelectMenu
            v-model="selectedDays"
            :aria-label="t('apps_sync_select_duration')"
            :items="[
              { label: t('apps_sync_last_days', { days: 30 }), value: 30 },
              { label: t('apps_sync_last_days', { days: 90 }), value: 90 },
              { label: t('apps_sync_last_days', { days: 180 }), value: 180 },
              { label: t('apps_sync_last_days', { days: 365 }), value: 365 }
            ]"
            value-key="value"
            label-key="label"
            :placeholder="t('apps_sync_select_duration')"
          />
        </div>
      </template>

      <template #footer>
        <div class="flex justify-end gap-2">
          <UButton
            color="neutral"
            variant="outline"
            @click="
              () => {
                ultrahumanAdvancedSyncModalOpen = false
              }
            "
          >
            {{ t('apps_button_cancel') }}
          </UButton>
          <UButton
            color="primary"
            :disabled="!selectedDays"
            @click="
              () => {
                $emit('sync', 'ultrahuman', selectedDays)
                ultrahumanAdvancedSyncModalOpen = false
              }
            "
          >
            {{ t('apps_button_sync') }}
          </UButton>
        </div>
      </template>
    </UModal>

    <UModal
      v-model:open="intervalsSettingsModalOpen"
      :title="t('apps_settings_title', { provider: 'Intervals.icu' })"
      :description="t('apps_intervals_settings_desc')"
    >
      <template #body>
        <div class="space-y-6 sm:min-w-[400px]">
          <UFormField
            :label="t('apps_intervals_readiness_label')"
            :description="t('apps_intervals_readiness_desc')"
          >
            <USelectMenu
              :model-value="getProviderSettings('intervals')?.readinessScale || 'STANDARD'"
              :items="[
                { label: t('apps_scale_standard'), value: 'STANDARD' },
                { label: t('apps_scale_ten'), value: 'TEN_POINT' },
                { label: t('apps_scale_polar'), value: 'POLAR' },
                { label: t('apps_scale_hrv4training'), value: 'HRV4TRAINING' }
              ]"
              value-key="value"
              class="w-full"
              @update:model-value="
                (value: any) =>
                  $emit('updateSetting', 'intervals', 'settings', {
                    ...getProviderSettings('intervals'),
                    readinessScale: value
                  })
              "
            />
          </UFormField>

          <UFormField
            :label="t('apps_intervals_sleep_label')"
            :description="t('apps_intervals_sleep_desc')"
          >
            <USelectMenu
              :model-value="getProviderSettings('intervals')?.sleepScoreScale || 'STANDARD'"
              :items="[
                { label: t('apps_scale_standard'), value: 'STANDARD' },
                { label: t('apps_scale_ten'), value: 'TEN_POINT' },
                { label: t('apps_scale_polar'), value: 'POLAR' }
              ]"
              value-key="value"
              class="w-full"
              @update:model-value="
                (value: any) =>
                  $emit('updateSetting', 'intervals', 'settings', {
                    ...getProviderSettings('intervals'),
                    sleepScoreScale: value
                  })
              "
            />
          </UFormField>

          <UFormField
            :label="t('apps_intervals_planned_label')"
            :description="t('apps_intervals_planned_desc')"
          >
            <UCheckbox
              :model-value="getProviderSettings('intervals')?.importPlannedWorkouts !== false"
              :label="t('apps_intervals_enable_sync')"
              @update:model-value="
                (checked: any) =>
                  $emit('updateSetting', 'intervals', 'settings', {
                    ...getProviderSettings('intervals'),
                    importPlannedWorkouts: !!checked
                  })
              "
            />
          </UFormField>

          <UFormField
            :label="t('apps_option_activities')"
            :description="t('apps_intervals_activities_desc', { provider: 'Intervals.icu' })"
          >
            <UCheckbox
              :model-value="intervalsIngestWorkouts"
              :label="t('apps_option_ingest_activities')"
              @update:model-value="
                (checked: any) => $emit('updateSetting', 'intervals', 'ingestWorkouts', !!checked)
              "
            />
          </UFormField>

          <UFormField
            :label="t('apps_option_wellness')"
            :description="t('apps_intervals_wellness_desc')"
          >
            <UCheckbox
              :model-value="isProviderSettingEnabled('intervals', 'ingestWellness')"
              :label="t('apps_option_ingest_wellness')"
              @update:model-value="
                (checked: any) => updateProviderSetting('intervals', 'ingestWellness', !!checked)
              "
            />
          </UFormField>

          <UFormField
            :label="t('apps_intervals_nutrition_label')"
            :description="t('apps_intervals_nutrition_desc')"
          >
            <UCheckbox
              :model-value="getProviderSettings('intervals')?.exportNutrition === true"
              :label="t('apps_intervals_nutrition_checkbox')"
              @update:model-value="
                (checked: any) =>
                  $emit('updateSetting', 'intervals', 'settings', {
                    ...getProviderSettings('intervals'),
                    exportNutrition: !!checked
                  })
              "
            />
          </UFormField>

          <UFormField
            :label="t('apps_intervals_sports_label')"
            :description="t('apps_intervals_sports_desc')"
          >
            <UCheckbox
              :model-value="
                getProviderSettings('intervals')?.autoSyncSportSettingsOnManualSync === true
              "
              :label="t('apps_intervals_sports_checkbox')"
              @update:model-value="
                (checked: any) =>
                  $emit('updateSetting', 'intervals', 'settings', {
                    ...getProviderSettings('intervals'),
                    autoSyncSportSettingsOnManualSync: !!checked
                  })
              "
            />
          </UFormField>

          <p class="text-xs text-muted">
            {{ t('apps_intervals_note') }}
          </p>
        </div>
      </template>

      <template #footer>
        <div class="flex justify-end">
          <UButton
            color="neutral"
            variant="outline"
            @click="
              () => {
                intervalsSettingsModalOpen = false
              }
            "
          >
            {{ t('apps_button_close') }}
          </UButton>
        </div>
      </template>
    </UModal>

    <UModal
      v-model:open="providerSettingsModalOpen"
      :title="selectedProviderSettings?.title"
      :description="selectedProviderSettings?.description"
    >
      <template #body>
        <div v-if="selectedProviderSettings" class="space-y-6 sm:min-w-[400px]">
          <UFormField
            v-for="option in selectedProviderOptions"
            :key="`${selectedProviderKey}-${option.key}`"
            :label="option.title"
            :description="option.description"
          >
            <template v-if="option.type === 'select'">
              <USelectMenu
                :model-value="getProviderOptionValue(selectedProviderKey, option)"
                :items="option.options || []"
                class="w-full"
                value-key="value"
                @update:model-value="
                  (value: any) =>
                    updateProviderOption(selectedProviderKey, option, value?.value ?? value)
                "
              />
            </template>
            <template v-else-if="option.type === 'switch'">
              <USwitch
                :model-value="getProviderOptionValue(selectedProviderKey, option)"
                :label="option.label"
                @update:model-value="
                  (checked: any) => updateProviderOption(selectedProviderKey, option, !!checked)
                "
              />
            </template>
            <template v-else>
              <UCheckbox
                :model-value="getProviderOptionValue(selectedProviderKey, option)"
                :label="option.label"
                @update:model-value="
                  (checked: any) => updateProviderOption(selectedProviderKey, option, !!checked)
                "
              />
            </template>
          </UFormField>

          <p class="text-xs text-muted">
            {{ t('apps_provider_note') }}
          </p>
        </div>
      </template>

      <template #footer>
        <div class="flex justify-end">
          <UButton
            color="neutral"
            variant="outline"
            @click="
              () => {
                providerSettingsModalOpen = false
              }
            "
          >
            {{ t('apps_button_close') }}
          </UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { GARMIN_HISTORY_NOT_SHARED_MESSAGE } from '#shared/garmin'
  type ProviderSettingOption =
    | {
        key: string
        title: string
        description: string
        label: string
        target: 'root'
        type?: 'switch' | 'select'
        options?: { label: string; value: any }[]
      }
    | {
        key: string
        title: string
        description: string
        label: string
        target: 'settings'
        type?: 'switch' | 'select'
        options?: { label: string; value: any }[]
      }

  type ProviderSettingsDefinition = {
    provider: string
    title: string
    description: string
    options: ProviderSettingOption[]
  }

  const intervalsOauthEnabled = useRuntimeConfig().public.intervalsOauthEnabled !== false

  const props = defineProps<{
    intervalsConnected: boolean
    intervalsIngestWorkouts: boolean
    whoopConnected: boolean
    whoopIngestWorkouts: boolean
    ouraConnected: boolean
    ouraIngestWorkouts: boolean
    withingsConnected: boolean
    withingsIngestWorkouts: boolean
    yazioConnected: boolean
    fitbitConnected: boolean
    stravaConnected: boolean
    stravaIngestWorkouts: boolean
    rouvyConnected: boolean
    hevyConnected: boolean
    hevyIngestWorkouts: boolean
    liftosaurConnected: boolean
    liftosaurIngestWorkouts: boolean
    polarConnected: boolean
    polarIngestWorkouts: boolean
    garminConnected: boolean
    garminIngestWorkouts: boolean
    garminErrorMessage?: string | null
    ultrahumanConnected: boolean
    ultrahumanIngestWorkouts: boolean
    telegramConnected: boolean
    syncingProviders: Set<string>
    integrationSettings: Record<string, any>
    wahooConnected: boolean
    wahooIngestWorkouts: boolean
  }>()

  const { t } = useTranslate('settings')
  const { signIn } = useAuth()
  const coachingStore = useCoachingStore()
  const { trackIntegrationConnectStart } = useAnalytics()
  const advancedSyncModalOpen = ref(false)
  const advancedSyncProvider = ref<'intervals' | 'liftosaur'>('intervals')
  const advancedSyncProviderName = computed(() =>
    advancedSyncProvider.value === 'liftosaur' ? 'Liftosaur' : 'Intervals.icu'
  )
  const ultrahumanAdvancedSyncModalOpen = ref(false)
  const intervalsSettingsModalOpen = ref(false)
  const providerSettingsModalOpen = ref(false)
  const selectedProvider = ref<string | null>(null)
  const selectedDays = ref<number | undefined>()
  const emit = defineEmits<{
    disconnect: [provider: string]
    sync: [provider: string, days?: number]
    'sync-profile': [provider: string, restoreDeletedProfiles?: boolean]
    'connect-telegram': []
    updateSetting: [provider: string, setting: string, value: any]
  }>()

  const providerSettingsDefinitions = computed<Record<string, ProviderSettingsDefinition>>(() => ({
    whoop: {
      provider: 'whoop',
      title: t.value('apps_settings_title', { provider: 'WHOOP' }),
      description: t.value('apps_provider_choose_data', { provider: 'WHOOP' }),
      options: [
        {
          key: 'ingestWorkouts',
          title: t.value('apps_option_activities'),
          description: t.value('apps_provider_completed_workouts_desc', { provider: 'WHOOP' }),
          label: t.value('apps_option_ingest_activities'),
          target: 'root'
        },
        {
          key: 'ingestWellness',
          title: t.value('apps_option_wellness'),
          description: t.value('apps_provider_whoop_wellness_desc'),
          label: t.value('apps_option_ingest_wellness'),
          target: 'settings'
        }
      ]
    },
    oura: {
      provider: 'oura',
      title: t.value('apps_settings_title', { provider: 'Oura' }),
      description: t.value('apps_provider_choose_data', { provider: 'Oura' }),
      options: [
        {
          key: 'ingestWorkouts',
          title: t.value('apps_option_activities'),
          description: t.value('apps_provider_completed_workouts_desc', { provider: 'Oura' }),
          label: t.value('apps_option_ingest_activities'),
          target: 'root'
        },
        {
          key: 'ingestWellness',
          title: t.value('apps_option_wellness'),
          description: t.value('apps_provider_oura_wellness_desc'),
          label: t.value('apps_option_ingest_wellness'),
          target: 'settings'
        }
      ]
    },
    withings: {
      provider: 'withings',
      title: t.value('apps_settings_title', { provider: 'Withings' }),
      description: t.value('apps_provider_choose_data', { provider: 'Withings' }),
      options: [
        {
          key: 'ingestWorkouts',
          title: t.value('apps_option_activities'),
          description: t.value('apps_provider_withings_workouts_desc'),
          label: t.value('apps_option_ingest_activities'),
          target: 'root'
        },
        {
          key: 'ingestWellness',
          title: t.value('apps_option_wellness'),
          description: t.value('apps_provider_withings_wellness_desc'),
          label: t.value('apps_option_ingest_wellness'),
          target: 'settings'
        }
      ]
    },
    yazio: {
      provider: 'yazio',
      title: t.value('apps_settings_title', { provider: 'YAZIO' }),
      description: t.value('apps_provider_choose_data', { provider: 'YAZIO' }),
      options: [
        {
          key: 'ingestNutrition',
          title: t.value('apps_option_nutrition'),
          description: t.value('apps_provider_yazio_nutrition_desc'),
          label: t.value('apps_option_ingest_nutrition'),
          target: 'settings'
        }
      ]
    },
    fitbit: {
      provider: 'fitbit',
      title: t.value('apps_settings_title', { provider: 'Fitbit' }),
      description: t.value('apps_provider_choose_data', { provider: 'Fitbit' }),
      options: [
        {
          key: 'ingestNutrition',
          title: t.value('apps_option_nutrition'),
          description: t.value('apps_provider_fitbit_nutrition_desc'),
          label: t.value('apps_option_ingest_nutrition'),
          target: 'settings'
        }
      ]
    },
    strava: {
      provider: 'strava',
      title: t.value('apps_settings_title', { provider: 'Strava' }),
      description: t.value('apps_provider_choose_data', { provider: 'Strava' }),
      options: [
        {
          key: 'ingestWorkouts',
          title: t.value('apps_option_activities'),
          description: t.value('apps_intervals_activities_desc', { provider: 'Strava' }),
          label: t.value('apps_option_ingest_activities'),
          target: 'root'
        }
      ]
    },
    hevy: {
      provider: 'hevy',
      title: t.value('apps_settings_title', { provider: 'Hevy' }),
      description: t.value('apps_provider_choose_data', { provider: 'Hevy' }),
      options: [
        {
          key: 'ingestWorkouts',
          title: t.value('apps_option_activities'),
          description: t.value('apps_provider_strength_workouts_desc', { provider: 'Hevy' }),
          label: t.value('apps_option_ingest_activities'),
          target: 'root'
        }
      ]
    },
    liftosaur: {
      provider: 'liftosaur',
      title: t.value('apps_settings_title', { provider: 'Liftosaur' }),
      description: t.value('apps_provider_choose_data', { provider: 'Liftosaur' }),
      options: [
        {
          key: 'ingestWorkouts',
          title: t.value('apps_option_completed_workouts'),
          description: t.value('apps_provider_strength_workouts_desc', { provider: 'Liftosaur' }),
          label: t.value('apps_option_ingest_workouts'),
          target: 'root'
        },
        {
          key: 'ingestMeasurements',
          title: t.value('apps_option_body_measurements'),
          description: t.value('apps_provider_liftosaur_measurements_desc'),
          label: t.value('apps_option_ingest_measurements'),
          target: 'settings'
        }
      ]
    },
    polar: {
      provider: 'polar',
      title: t.value('apps_settings_title', { provider: 'Polar' }),
      description: t.value('apps_provider_choose_data', { provider: 'Polar' }),
      options: [
        {
          key: 'ingestWorkouts',
          title: t.value('apps_option_activities'),
          description: t.value('apps_provider_completed_workouts_desc', { provider: 'Polar' }),
          label: t.value('apps_option_ingest_activities'),
          target: 'root'
        },
        {
          key: 'ingestWellness',
          title: t.value('apps_option_wellness'),
          description: t.value('apps_provider_polar_wellness_desc'),
          label: t.value('apps_option_ingest_wellness'),
          target: 'settings'
        }
      ]
    },
    garmin: {
      provider: 'garmin',
      title: t.value('apps_settings_title', { provider: 'Garmin' }),
      description: t.value('apps_provider_choose_data', { provider: 'Garmin' }),
      options: [
        {
          key: 'ingestWorkouts',
          title: t.value('apps_option_activities'),
          description: t.value('apps_intervals_activities_desc', { provider: 'Garmin' }),
          label: t.value('apps_option_ingest_activities'),
          target: 'root'
        },
        {
          key: 'ingestWellness',
          title: t.value('apps_option_wellness'),
          description: t.value('apps_provider_garmin_wellness_desc'),
          label: t.value('apps_option_ingest_wellness'),
          target: 'settings'
        }
      ]
    },
    ultrahuman: {
      provider: 'ultrahuman',
      title: t.value('apps_settings_title', { provider: 'Ultrahuman' }),
      description: t.value('apps_provider_choose_data', { provider: 'Ultrahuman' }),
      options: [
        {
          key: 'ingestWellness',
          title: t.value('apps_option_wellness'),
          description: t.value('apps_provider_ultrahuman_wellness_desc'),
          label: t.value('apps_option_ingest_wellness'),
          target: 'settings'
        },
        {
          key: 'autoSync',
          title: t.value('apps_option_auto_sync'),
          description: t.value('apps_option_auto_sync_desc'),
          label: t.value('apps_option_enabled'),
          target: 'settings',
          type: 'switch'
        },
        {
          key: 'preferredSyncTime',
          title: t.value('apps_option_sync_time'),
          description: t.value('apps_option_sync_time_desc'),
          label: t.value('apps_option_select_time'),
          target: 'settings',
          type: 'select',
          options: Array.from({ length: 24 }, (_, i) => ({
            label: `${i.toString().padStart(2, '0')}:00`,
            value: `${i.toString().padStart(2, '0')}:00`
          }))
        }
      ]
    }
  }))

  const selectedProviderSettings = computed(() =>
    selectedProvider.value
      ? providerSettingsDefinitions.value[selectedProvider.value] || null
      : null
  )
  const selectedProviderKey = computed(() => selectedProviderSettings.value?.provider || '')
  const selectedProviderOptions = computed(() => selectedProviderSettings.value?.options || [])

  function openProviderSettings(provider: string) {
    selectedProvider.value = provider
    providerSettingsModalOpen.value = true
  }

  // Names this page, since next-auth otherwise returns to where the last sign-in went.
  function connectAccount(provider: 'intervals' | 'strava') {
    return signIn(provider, { callbackUrl: window.location.href, link: true })
  }

  function getProviderSettings(provider: string) {
    return props.integrationSettings?.[provider] || {}
  }

  function isProviderSettingEnabled(provider: string, key: 'ingestWellness' | 'ingestNutrition') {
    return getProviderSettings(provider)?.[key] !== false
  }

  function updateProviderSetting(
    provider: string,
    key: 'ingestWellness' | 'ingestNutrition',
    value: boolean
  ) {
    emit('updateSetting', provider, 'settings', {
      ...getProviderSettings(provider),
      [key]: value
    })
  }

  function getProviderOptionValue(provider: string, option: ProviderSettingOption) {
    if (option.target === 'root') {
      switch (provider) {
        case 'whoop':
          return props.whoopIngestWorkouts
        case 'oura':
          return props.ouraIngestWorkouts
        case 'withings':
          return props.withingsIngestWorkouts
        case 'polar':
          return props.polarIngestWorkouts
        case 'garmin':
          return props.garminIngestWorkouts
        case 'ultrahuman':
          return props.ultrahumanIngestWorkouts
        case 'hevy':
          return props.hevyIngestWorkouts
        case 'liftosaur':
          return props.liftosaurIngestWorkouts
        case 'strava':
          return props.stravaIngestWorkouts
        default:
          return true
      }
    }

    const settings = getProviderSettings(provider)
    const value = settings?.[option.key]

    if (value === undefined || value === null) {
      // Defaults for Ultrahuman
      if (provider === 'ultrahuman') {
        if (option.key === 'autoSync') return true
        if (option.key === 'preferredSyncTime') return '08:00'
        if (option.key === 'ingestWellness') return true
      }
      return false
    }

    return value
  }

  function updateProviderOption(provider: string, option: ProviderSettingOption, value: any) {
    if (option.target === 'root') {
      emit('updateSetting', provider, option.key, value)
    } else {
      emit('updateSetting', provider, 'settings', {
        ...getProviderSettings(provider),
        [option.key]: value
      })
    }
  }

  const intervalsActions = computed(() => [
    [
      {
        label: t.value('apps_action_sync_profile'),
        icon: 'i-ph-user-bold',
        onSelect: () => emit('sync-profile', 'intervals')
      },
      // Only offered after a sport profile was deleted, which syncs otherwise leave deleted.
      ...(getProviderSettings('intervals').deletedSportProfileIds?.length
        ? [
            {
              label: t.value('apps_action_restore_profiles'),
              icon: 'i-ph-arrow-u-up-left-bold',
              onSelect: () => emit('sync-profile', 'intervals', true)
            }
          ]
        : []),
      {
        label: t.value('apps_action_advanced_sync'),
        icon: 'i-ph-repeat-bold',
        onSelect: () => {
          advancedSyncProvider.value = 'intervals'
          advancedSyncModalOpen.value = true
        }
      },
      {
        label: t.value('apps_action_settings'),
        icon: 'i-ph-gear-six-bold',
        onSelect: () => {
          intervalsSettingsModalOpen.value = true
        }
      }
    ],
    [
      {
        label: t.value('apps_disconnect'),
        icon: 'i-ph-trash-bold',
        color: 'error' as const,
        disabled: coachingStore.isCoachingMode,
        onSelect: () => emit('disconnect', 'intervals')
      }
    ]
  ])

  const wahooActions = computed(() => [
    [
      {
        label: t.value('apps_option_ingest_workouts'),
        type: 'checkbox' as const,
        checked: props.wahooIngestWorkouts,
        onUpdateChecked: (checked: boolean) =>
          emit('updateSetting', 'wahoo', 'ingestWorkouts', checked)
      }
    ],
    [
      {
        label: t.value('apps_disconnect'),
        icon: 'i-ph-trash-bold',
        color: 'error' as const,
        disabled: coachingStore.isCoachingMode,
        onSelect: () => emit('disconnect', 'wahoo')
      }
    ]
  ])

  const whoopActions = computed(() => [
    [
      {
        label: t.value('apps_action_settings'),
        icon: 'i-ph-gear-six-bold',
        onSelect: () => openProviderSettings('whoop')
      }
    ],
    [
      {
        label: t.value('apps_disconnect'),
        icon: 'i-ph-trash-bold',
        color: 'error' as const,
        disabled: coachingStore.isCoachingMode,
        onSelect: () => emit('disconnect', 'whoop')
      }
    ]
  ])

  const ouraActions = computed(() => [
    [
      {
        label: t.value('apps_action_settings'),
        icon: 'i-ph-gear-six-bold',
        onSelect: () => openProviderSettings('oura')
      }
    ],
    [
      {
        label: t.value('apps_disconnect'),
        icon: 'i-ph-trash-bold',
        color: 'error' as const,
        disabled: coachingStore.isCoachingMode,
        onSelect: () => emit('disconnect', 'oura')
      }
    ]
  ])

  const withingsActions = computed(() => [
    [
      {
        label: t.value('apps_action_settings'),
        icon: 'i-ph-gear-six-bold',
        onSelect: () => openProviderSettings('withings')
      }
    ],
    [
      {
        label: t.value('apps_disconnect'),
        icon: 'i-ph-trash-bold',
        color: 'error' as const,
        disabled: coachingStore.isCoachingMode,
        onSelect: () => emit('disconnect', 'withings')
      }
    ]
  ])

  const yazioActions = computed(() => [
    [
      {
        label: t.value('apps_action_settings'),
        icon: 'i-ph-gear-six-bold',
        onSelect: () => openProviderSettings('yazio')
      }
    ],
    [
      {
        label: t.value('apps_disconnect'),
        icon: 'i-ph-trash-bold',
        color: 'error' as const,
        disabled: coachingStore.isCoachingMode,
        onSelect: () => emit('disconnect', 'yazio')
      }
    ]
  ])

  const fitbitActions = computed(() => [
    [
      {
        label: t.value('apps_action_settings'),
        icon: 'i-ph-gear-six-bold',
        onSelect: () => openProviderSettings('fitbit')
      }
    ],
    [
      {
        label: t.value('apps_disconnect'),
        icon: 'i-ph-trash-bold',
        color: 'error' as const,
        disabled: coachingStore.isCoachingMode,
        onSelect: () => emit('disconnect', 'fitbit')
      }
    ]
  ])

  const hevyActions = computed(() => [
    [
      {
        label: t.value('apps_action_settings'),
        icon: 'i-ph-gear-six-bold',
        onSelect: () => openProviderSettings('hevy')
      }
    ],
    [
      {
        label: t.value('apps_disconnect'),
        icon: 'i-ph-trash-bold',
        color: 'error' as const,
        disabled: coachingStore.isCoachingMode,
        onSelect: () => emit('disconnect', 'hevy')
      }
    ]
  ])

  const liftosaurActions = computed(() => [
    [
      {
        label: t.value('apps_action_advanced_sync'),
        icon: 'i-ph-repeat-bold',
        onSelect: () => {
          advancedSyncProvider.value = 'liftosaur'
          advancedSyncModalOpen.value = true
        }
      },
      {
        label: t.value('apps_action_settings'),
        icon: 'i-ph-gear-six-bold',
        onSelect: () => openProviderSettings('liftosaur')
      }
    ],
    [
      {
        label: t.value('apps_disconnect'),
        icon: 'i-ph-trash-bold',
        color: 'error' as const,
        disabled: coachingStore.isCoachingMode,
        onSelect: () => emit('disconnect', 'liftosaur')
      }
    ]
  ])

  const stravaActions = computed(() => [
    [
      {
        label: t.value('apps_action_settings'),
        icon: 'i-ph-gear-six-bold',
        onSelect: () => openProviderSettings('strava')
      }
    ],
    [
      {
        label: t.value('apps_disconnect'),
        icon: 'i-ph-trash-bold',
        color: 'error' as const,
        disabled: coachingStore.isCoachingMode,
        onSelect: () => emit('disconnect', 'strava')
      }
    ]
  ])

  const rouvyActions = computed(() => [
    [
      {
        label: t.value('apps_disconnect'),
        icon: 'i-ph-trash-bold',
        color: 'error' as const,
        disabled: coachingStore.isCoachingMode,
        onSelect: () => emit('disconnect', 'rouvy')
      }
    ]
  ])

  const polarActions = computed(() => [
    [
      {
        label: t.value('apps_action_settings'),
        icon: 'i-ph-gear-six-bold',
        onSelect: () => openProviderSettings('polar')
      }
    ],
    [
      {
        label: t.value('apps_disconnect'),
        icon: 'i-ph-trash-bold',
        color: 'error' as const,
        disabled: coachingStore.isCoachingMode,
        onSelect: () => emit('disconnect', 'polar')
      }
    ]
  ])

  const garminActions = computed(() => [
    [
      {
        label: t.value('apps_action_settings'),
        icon: 'i-ph-gear-six-bold',
        onSelect: () => openProviderSettings('garmin')
      }
    ],
    [
      {
        label: t.value('apps_disconnect'),
        icon: 'i-ph-trash-bold',
        color: 'error' as const,
        disabled: coachingStore.isCoachingMode,
        onSelect: () => emit('disconnect', 'garmin')
      }
    ]
  ])

  const ultrahumanActions = computed(() => [
    [
      {
        label: t.value('apps_action_advanced_sync'),
        icon: 'i-ph-repeat-bold',
        onSelect: () => {
          ultrahumanAdvancedSyncModalOpen.value = true
        }
      },
      {
        label: t.value('apps_action_settings'),
        icon: 'i-ph-gear-six-bold',
        onSelect: () => openProviderSettings('ultrahuman')
      }
    ],
    [
      {
        label: t.value('apps_disconnect'),
        icon: 'i-ph-trash-bold',
        color: 'error' as const,
        disabled: coachingStore.isCoachingMode,
        onSelect: () => emit('disconnect', 'ultrahuman')
      }
    ]
  ])

  const telegramActions = computed(() => [
    [
      {
        label: t.value('apps_disconnect'),
        icon: 'i-ph-trash-bold',
        color: 'error' as const,
        disabled: coachingStore.isCoachingMode,
        onSelect: () => emit('disconnect', 'telegram')
      }
    ]
  ])

  const isStravaDisabled = computed(() => {
    const config = useRuntimeConfig()
    return config.public.stravaEnabled === false
  })

  const isWhoopDisabled = computed(() => {
    const hostname = import.meta.client ? window.location.hostname : useRequestURL().hostname
    return hostname === 'coachwatts.com' || hostname === 'www.coachwatts.com'
  })
</script>
