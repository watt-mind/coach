<template>
  <section class="rounded-xl border border-default bg-default p-4 sm:p-5">
    <div class="mb-4 flex items-center justify-between gap-3">
      <div class="min-w-0">
        <h2 class="text-base font-semibold text-highlighted">
          <NuxtLink to="/nutrition" class="hover:text-primary">
            {{ t('nutrition_fueling_title') }}
          </NuxtLink>
        </h2>
        <p v-if="!loading" class="text-sm text-muted">{{ dayLabel }}</p>
      </div>
      <UDropdownMenu :items="menuItems">
        <UButton
          icon="i-ph-dots-three-bold"
          color="neutral"
          variant="ghost"
          size="sm"
          :loading="generating"
          :aria-label="$t({ key: 'navbar_more_actions', ns: 'common' })"
        />
      </UDropdownMenu>
    </div>

    <div v-if="loading && !nutrition" class="space-y-4">
      <USkeleton class="h-24 w-64 max-w-full" />
      <USkeleton class="h-12 w-full" />
    </div>

    <div v-else-if="!nutrition && loadFailed" class="space-y-2">
      <p class="text-sm text-muted" role="alert">{{ tNutrition('detail_load_error') }}</p>
      <UButton size="sm" color="neutral" variant="outline" @click="emit('refresh')">
        {{ $t({ key: 'retry', ns: 'common' }) }}
      </UButton>
    </div>

    <div v-else-if="!nutrition" class="space-y-3">
      <p class="text-sm text-muted">{{ t('nutrition_fueling_empty_unlock') }}</p>
      <div class="flex gap-2">
        <UButton
          :loading="generating"
          variant="outline"
          color="neutral"
          size="sm"
          icon="i-ph-sparkle-bold"
          @click="handleGenerate"
        >
          {{ t('nutrition_fueling_generate_button') }}
        </UButton>
        <UButton to="/plan" variant="outline" color="neutral" size="sm">
          {{ t('nutrition_fueling_set_goal_button') }}
        </UButton>
      </div>
    </div>

    <!-- What to eat next, beside what the day has so far. -->
    <div v-else class="grid gap-5 sm:grid-cols-2 sm:gap-8">
      <NutritionNextFueling
        :feed="feed"
        :loading="loadingFeed && !feed"
        compact
        @log="logFood"
        @stale="handleStaleFeed"
      >
        <template #actions>
          <UButton
            to="/nutrition"
            trailing-icon="i-ph-arrow-right-bold"
            color="neutral"
            variant="ghost"
            size="sm"
          >
            {{ t('nutrition_fueling_open_plan') }}
          </UButton>
        </template>
      </NutritionNextFueling>

      <div class="space-y-4 border-t border-default pt-4 sm:border-t-0 sm:pt-0">
        <NutritionDayIntake
          :nutrition="nutrition"
          :settings="settings"
          :weight="weight"
          :fuel-state="fuelState"
          compact
        />

        <button
          v-if="nutrition.breakdown"
          type="button"
          class="block rounded-md text-left text-sm text-muted hover:text-default focus-visible:outline-2 focus-visible:outline-primary"
          @click="showExplainModal = true"
        >
          <span v-if="!chainCalibration?.isCalibrating" class="tabular-nums">
            {{ t('nutrition_fueling_estimated_level', { percent: nutrition.percentage }) }}
          </span>
          <span v-else>
            {{
              t('nutrition_fueling_calibration_note', {
                current: chainCalibration.anchoredDays,
                total: 7
              })
            }}
          </span>
        </button>

        <div :class="{ 'md:hidden': hydrationInProfileCard }">
          <DashboardHydrationQuickCard
            :nutrition="nutrition"
            :settings="settings"
            :date="nutritionDate"
            embedded
            embedded-plain
            add-only
            :show-header="false"
            :show-journal-button="false"
            :title="t('nutrition_fueling_hydration')"
            @refresh="emit('refresh')"
          />
        </div>
      </div>
    </div>

    <DashboardGlycogenExplainModal
      v-if="nutrition?.breakdown"
      v-model="showExplainModal"
      :percentage="nutrition.percentage"
      :state="nutrition.state || 1"
      :advice="nutrition.advice || ''"
      :breakdown="nutrition.breakdown"
      :coach-tip="coachTip"
      :projection-note="feed?.nextWindow ? t('nutrition_fueling_projection_note') : undefined"
    />

    <NutritionFoodItemModal
      v-model:open="showItemModal"
      :nutrition-id="itemJournal?.id"
      :date="itemJournal?.date ?? nutritionDate"
      mode="add"
      :initial-data="itemModalData"
      @updated="emit('refresh')"
    />
  </section>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { ABSORPTION_ADVICE } from '~/utils/absorption-advice'
  import { mealTypeForWindow } from '~/utils/nutrition-timeline'

  const { errorText } = useServerMessage()
  const { t: tCommon } = useTranslate('common')

  const props = defineProps<{
    nutrition: any
    nutritionDate: string
    activeFeed?: any
    loadingFeed?: boolean
    workouts?: any[]
    settings?: any
    weight?: number
    loading?: boolean
    /** The journal of the day could not be read, which says nothing about whether there is one. */
    loadFailed?: boolean
  }>()

  const emit = defineEmits<{
    refresh: []
    staleFeed: []
  }>()

  const { t } = useTranslate('dashboard')
  const { t: tNutrition } = useTranslate('nutrition')
  const userStore = useUserStore()
  const { windowName } = useFuelingWindowName()
  const toast = useToast()

  // The profile card already offers quick-add hydration, unless the athlete hid it there.
  const hydrationInProfileCard = computed(
    () => userStore.user?.dashboardSettings?.athleteProfile?.hydration?.enabled ?? false
  )

  const generating = ref(false)
  const showExplainModal = ref(false)
  const showItemModal = ref(false)
  const itemModalData = ref<any>(null)
  const itemJournal = shallowRef<{ date: string; id?: string }>()

  // The same answer as on the nutrition page, asked again whenever the day changes.
  const localFeed = ref<any>(null)
  const localLoadingFeed = ref(true)
  const hasProvidedFeed = computed(() => props.activeFeed !== undefined)
  const feed = computed(() => (hasProvidedFeed.value ? props.activeFeed : localFeed.value))
  const loadingFeed = computed(() =>
    hasProvidedFeed.value ? Boolean(props.loadingFeed) : localLoadingFeed.value
  )

  async function loadFeed() {
    localLoadingFeed.value = true
    try {
      localFeed.value = await ($fetch as any)('/api/nutrition/active-feed')
    } catch (error) {
      console.error('Failed to load the next fueling window:', error)
      localFeed.value = null
    } finally {
      localLoadingFeed.value = false
    }
  }

  function handleStaleFeed() {
    if (hasProvidedFeed.value) emit('staleFeed')
    else void loadFeed()
  }

  onMounted(() => {
    if (hasProvidedFeed.value) return
    watch(
      () => props.nutrition,
      (nutrition) => {
        if (nutrition) loadFeed()
      },
      { immediate: true }
    )
  })

  function logFood(window: any) {
    itemJournal.value = { date: props.nutritionDate, id: props.nutrition?.id }
    itemModalData.value = {
      mealType: mealTypeForWindow({
        type: window?.type,
        meals: window?.slotName ? [window.slotName] : []
      }),
      mealChosen: Boolean(window?.slotName)
    }
    showItemModal.value = true
  }

  const menuItems = computed(() => [
    [
      {
        label: t.value('nutrition_fueling_open_journal'),
        icon: 'i-ph-arrow-right-bold',
        to: `/nutrition/${props.nutritionDate}`
      },
      {
        label: t.value('nutrition_fueling_regenerate'),
        icon: 'i-ph-sparkle-bold',
        onSelect: () => {
          void handleGenerate()
        }
      },
      {
        label: t.value('nutrition_fueling_settings'),
        icon: 'i-ph-gear-six-bold',
        to: '/profile/settings?tab=nutrition'
      }
    ]
  ])

  const plan = computed(() => props.nutrition?.fuelingPlan)
  const chainCalibration = computed(() => props.nutrition?.chainCalibration)

  const coachTip = computed(() => {
    const nextWindow = feed.value?.nextWindow
    const portion = feed.value?.suggestedIntake
    if (!nextWindow || !portion || props.nutrition.state !== 3) return undefined

    const minutes = Math.round((new Date(nextWindow.startTime).getTime() - Date.now()) / 60000)
    const values = {
      window: windowName(nextWindow, { withWorkout: false }),
      target: nextWindow.targetCarbs,
      grams: portion.carbs
    }
    if (minutes <= 0) return t.value('nutrition_fueling_tip_window_active', values)
    const kind = ABSORPTION_ADVICE[portion.absorptionType] ?? 'next_kind_balanced'
    return `${t.value('nutrition_fueling_tip_window_upcoming', { ...values, minutes })} ${tNutrition.value(kind)}`
  })

  async function handleGenerate() {
    generating.value = true
    try {
      const response = await ($fetch as any)('/api/nutrition/generate-plan', {
        method: 'POST'
      })

      if (response.skipped) {
        toast.add({
          title: t.value('nutrition_fueling_locked_title'),
          description: t.value('nutrition_fueling_locked_desc'),
          color: 'warning'
        })
      } else if (response.success) {
        toast.add({
          title: t.value('nutrition_fueling_generation_done'),
          color: 'success'
        })
      } else {
        toast.add({
          title: t.value('nutrition_fueling_no_workout'),
          description: response.message,
          color: 'warning'
        })
      }
      emit('refresh')
    } catch (e: any) {
      toast.add({
        title: t.value('nutrition_fueling_generation_failed'),
        description: errorText(e) || tCommon.value('please_try_again'),
        color: 'error'
      })
    } finally {
      generating.value = false
    }
  }

  const fuelState = computed(() => {
    // Priority 1: Plan totals (Newest implementation)
    if (props.nutrition?.fuelingPlan?.dailyTotals?.fuelState) {
      return props.nutrition.fuelingPlan.dailyTotals.fuelState
    }
    // `nutrition.state` is deliberately not consulted here. It is the glycogen tank's depletion
    // tier from the live status (3 means empty), not the plan's fuel state (3 means a high-carb
    // performance day) - the two run in opposite directions, so a depleted athlete was labelled
    // "Performance". There is no such column on the nutrition record either.

    if (!plan.value) return 1

    // Priority 3: Scan ALL windows (handles merged TRANSITION windows)
    const allDescriptions = plan.value.windows?.map((w: any) => w.description || '').join(' ') || ''
    if (allDescriptions.includes('Fuel State 3')) return 3
    if (allDescriptions.includes('Fuel State 2')) return 2
    if (allDescriptions.includes('Fuel State 1')) return 1

    return 1
  })

  const stateLabel = computed(() => {
    if (!plan.value) return t.value('nutrition_fueling_no_plan')
    switch (fuelState.value) {
      case 3:
        return t.value('nutrition_fueling_state_performance')
      case 2:
        return t.value('nutrition_fueling_state_steady')
      default:
        return t.value('nutrition_fueling_state_eco')
    }
  })

  const dayLabel = computed(() => {
    const protocol = plan.value?.notes
      ?.find((note: string) => note.includes('Protocol'))
      ?.split(':')[0]
    return [stateLabel.value, protocol].filter(Boolean).join(' · ')
  })
</script>
