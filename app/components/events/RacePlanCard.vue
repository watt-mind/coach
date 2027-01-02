<template>
  <UCard v-if="isLoading || failed || plan" :ui="{ body: 'p-4 sm:p-5' }">
    <h2 class="text-base font-semibold text-highlighted">{{ t('race_plan_title') }}</h2>

    <div v-if="isLoading" class="mt-4 space-y-3">
      <USkeleton class="h-8 w-48" />
      <USkeleton class="h-4 w-full" />
      <USkeleton class="h-24 w-full" />
    </div>

    <div v-else-if="failed" class="mt-2 space-y-3">
      <p class="text-sm text-muted">{{ t('race_plan_failed') }}</p>
      <UButton
        color="neutral"
        variant="outline"
        size="sm"
        @click="
          () => {
            void load()
          }
        "
      >
        {{ t('race_plan_retry') }}
      </UButton>
    </div>

    <div v-else-if="plan" class="mt-4 space-y-6">
      <section v-if="prediction">
        <h3 class="text-sm font-semibold text-highlighted">{{ t('race_plan_time') }}</h3>
        <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
          <p class="text-2xl font-semibold text-highlighted tabular-nums">
            {{
              t('race_plan_range', {
                from: formatRaceClock(prediction.fastSec),
                to: formatRaceClock(prediction.slowSec)
              })
            }}
          </p>
          <UBadge :color="CONFIDENCE_COLORS[prediction.confidence]" variant="soft">
            {{ t(`race_plan_confidence_${prediction.confidence}`) }}
          </UBadge>
        </div>
        <p class="mt-2 text-sm text-muted">
          {{ basisText }}
          <NuxtLink
            v-if="prediction.basis.workout"
            :to="`/workouts/${prediction.basis.workout.id}`"
            class="font-medium text-primary hover:underline"
            >{{ prediction.basis.workout.title }}</NuxtLink
          >
        </p>
        <p class="mt-1 text-sm text-muted">
          {{ t(isMaybeFaster ? 'race_plan_today_easy' : 'race_plan_today') }}
        </p>
        <p v-if="prediction.shortLongestRunM === 0" class="mt-1 text-sm text-muted">
          {{ t('race_plan_no_long_run') }}
        </p>
        <p v-else-if="prediction.shortLongestRunM !== null" class="mt-1 text-sm text-muted">
          {{ t('race_plan_long_run', { distance: distanceLabel(prediction.shortLongestRunM, 0) }) }}
        </p>
      </section>
      <p v-else-if="plan.noPrediction" class="text-sm text-muted">
        {{ t(`race_plan_none_${plan.noPrediction}`) }}
      </p>

      <section v-if="plan.target && plan.sections.length">
        <h3 class="text-sm font-semibold text-highlighted">
          {{ t('race_plan_pacing', { time: formatRaceClock(plan.target.seconds) }) }}
        </h3>
        <p v-if="plan.unlikelyDuration" class="mt-1 text-sm text-muted">
          {{
            t(durationNoteKey, {
              time: formatRaceClock(plan.unlikelyDuration.seconds)
            })
          }}
        </p>
        <table v-if="!hasCoursePacing" class="mt-2 w-full text-sm">
          <thead>
            <tr class="text-left text-muted">
              <th class="py-2 pr-3 font-medium">{{ t('race_plan_section') }}</th>
              <th class="py-2 pr-3 text-right font-medium">{{ t('race_plan_pace') }}</th>
              <th class="py-2 text-right font-medium">{{ t('race_plan_clock') }}</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-default border-t border-default tabular-nums">
            <tr v-for="section in plan.sections" :key="section.fromM">
              <td class="py-2 pr-3 text-highlighted">{{ sectionLabel(section) }}</td>
              <td class="py-2 pr-3 text-right text-highlighted">
                {{ formatPace(section.paceSecPerKm, units) }}
              </td>
              <td class="py-2 text-right text-muted">{{ formatRaceClock(section.endSec) }}</td>
            </tr>
          </tbody>
        </table>
        <p v-if="hasClimb && !hasCoursePacing" class="mt-2 text-sm text-muted">
          {{ t('race_plan_climbs') }}
        </p>
      </section>

      <section v-if="power || plan.powerNeedsDuration">
        <h3 class="text-sm font-semibold text-highlighted">{{ t('race_plan_power') }}</h3>
        <template v-if="power">
          <p class="mt-1 text-2xl font-semibold text-highlighted tabular-nums">
            {{
              t('race_plan_power_range', {
                from: formatNumber(power.watts.low),
                to: formatNumber(power.watts.high)
              })
            }}
          </p>
          <p class="mt-2 text-sm text-muted">
            {{
              t(power.isLeg ? 'race_plan_power_leg' : 'race_plan_power_ride', {
                time: formatRaceClock(power.seconds)
              })
            }}
            {{
              t('race_plan_power_basis', {
                percent: rangeText(power.percent),
                ftp: formatNumber(power.ftp)
              })
            }}
          </p>
          <p v-if="power.climbWatts" class="mt-1 text-sm text-muted">
            {{ t('race_plan_power_climbs', { watts: formatNumber(power.climbWatts) }) }}
          </p>
          <p v-if="power.shortLongestRideSec !== null" class="mt-1 text-sm text-muted">
            {{
              t('race_plan_power_long_ride', { time: formatRaceClock(power.shortLongestRideSec) })
            }}
          </p>
        </template>
        <div v-else class="mt-1 space-y-3">
          <p class="text-sm text-muted">{{ t('race_plan_power_needs_duration') }}</p>
          <!-- The section about fueling has the same button. -->
          <UButton
            v-if="!plan.hasNutrition"
            color="neutral"
            variant="outline"
            size="sm"
            @click="emit('edit')"
          >
            {{ t('race_plan_add_duration') }}
          </UButton>
        </div>
      </section>

      <RaceCourseSection
        v-if="plan.courseLeg"
        :event-id="event.id"
        :leg="plan.courseLeg"
        :course="plan.course"
        @changed="load"
      />

      <section v-if="plan.hasNutrition">
        <h3 class="text-sm font-semibold text-highlighted">{{ t('race_plan_fueling') }}</h3>
        <template v-if="fueling">
          <p v-if="!plan.sections.length && plan.target" class="mt-1 text-sm text-muted">
            {{ t('race_plan_fueling_for', { time: formatRaceClock(plan.target.seconds) }) }}
          </p>
          <p v-if="fueling.isShort" class="mt-2 text-sm text-muted">
            {{ t('race_plan_no_fuel') }}
          </p>
          <div v-else class="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
            <UiStatCard
              v-if="fueling.carbsPerHour"
              flat
              :label="t('race_plan_carbs')"
              :value="formatNumber(fueling.carbsPerHour)"
              :unit="t('race_plan_unit_carbs')"
            />
            <UiStatCard
              v-if="fueling.fluidPerHourMl"
              flat
              :label="t('race_plan_fluid')"
              :value="rangeText(fueling.fluidPerHourMl)"
              :unit="t('race_plan_unit_fluid')"
            />
            <UiStatCard
              v-if="fueling.sodiumPerHourMg"
              flat
              :label="t('race_plan_sodium')"
              :value="formatNumber(fueling.sodiumPerHourMg)"
              :unit="t('race_plan_unit_sodium')"
            />
          </div>
          <p v-if="fueling.fluidPerHourMl" class="mt-2 text-sm text-muted">
            {{ t('race_plan_thirst') }}
          </p>
          <p v-if="fueling.carbsPerHour" class="mt-1 text-sm text-muted">
            {{ t('race_plan_carbs_total', { grams: formatNumber(fueling.carbsTotal) }) }}
          </p>
        </template>
        <div v-else class="mt-1 space-y-3">
          <p class="text-sm text-muted">{{ t('race_plan_needs_duration') }}</p>
          <UButton color="neutral" variant="outline" size="sm" @click="emit('edit')">
            {{ t('race_plan_add_duration') }}
          </UButton>
        </div>
      </section>

      <section>
        <h3 class="text-sm font-semibold text-highlighted">{{ t('race_plan_week') }}</h3>
        <ul class="mt-2 divide-y divide-default">
          <li
            v-for="{ step, daysBefore } in plan.week"
            :key="step"
            class="flex flex-col gap-x-4 gap-y-0.5 py-2 text-sm sm:flex-row"
          >
            <span class="shrink-0 font-medium text-highlighted sm:w-28">
              {{ dayLabel(daysBefore) }}
            </span>
            <span class="text-muted">{{ stepText(step) }}</span>
          </li>
        </ul>
      </section>
    </div>
  </UCard>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import RaceCourseSection from '~/components/events/RaceCourseSection.vue'
  import type { RacePlan, RaceSection, RaceWeekStep } from '~~/shared/race-plan'
  import { convertDistance, formatPace } from '~/utils/metrics'
  import { formatRaceClock } from '~/utils/race-clock'

  /** The likely finish time, pacing, fueling and last week of a coming race. */
  const props = defineProps<{
    event: {
      id: string
      date: string
      updatedAt: string
      elevation?: number | null
    }
  }>()

  const emit = defineEmits<{ edit: [] }>()

  const CONFIDENCE_COLORS = { high: 'success', medium: 'info', low: 'warning' } as const
  const DAY_MS = 24 * 60 * 60 * 1000

  const { t } = useTranslate('events')
  const { formatLocalizedDate } = useLocalizedDate()
  const { timezone } = useFormat()
  const { today } = useLocalDay()
  const { units, distanceUnit } = useDistanceUnits()

  const stateKey = `race-plan:${props.event.id}`
  const plan = usePageState<RacePlan | null>(stateKey, () => null)
  const isLoading = usePageLoading(stateKey)
  const fetchPage = usePageFetch()
  const failed = ref(false)

  const prediction = computed(() => plan.value?.prediction)
  const power = computed(() => plan.value?.power)
  const fueling = computed(() => plan.value?.fueling)
  const hasClimb = computed(() => (props.event.elevation ?? 0) > 0)

  // The paces for the parts of the course replace those for the start, the middle and the end.
  const hasCoursePacing = computed(() => {
    const sections = plan.value?.course?.sections ?? []
    return sections.length > 1 && sections.some(({ paceSecPerKm }) => paceSecPerKm !== null)
  })

  // Next to "the slower end is more likely" it would say the opposite.
  const isMaybeFaster = computed(
    () => prediction.value?.mayBeFaster && prediction.value.shortLongestRunM === null
  )

  const durationNoteKey = computed(() => {
    if (!plan.value?.unlikelyDuration?.isFaster) return 'race_plan_goal_slow'
    return plan.value.target?.source === 'event' ? 'race_plan_goal_brave' : 'race_plan_goal_fast'
  })

  const basisText = computed(() => {
    const basis = prediction.value?.basis
    if (!basis) return ''
    if (!basis.workout) return t.value('race_plan_basis_threshold')
    return t.value('race_plan_basis_run', {
      distance: distanceLabel(basis.distanceM, 1),
      time: formatRaceClock(basis.durationSec),
      date: formatLocalizedDate(basis.workout.date, {
        month: 'short',
        day: 'numeric',
        timeZone: timezone.value
      })
    })
  })

  const distanceNumber = (meters: number, decimals: number) =>
    formatNumber(convertDistance(meters, units.value), decimals, { trimZeros: true })

  const distanceLabel = (meters: number, decimals: number) =>
    `${distanceNumber(meters, decimals)} ${distanceUnit.value}`

  const sectionLabel = ({ fromM, toM }: RaceSection) =>
    t.value('race_plan_range', { from: distanceNumber(fromM, 1), to: distanceLabel(toM, 1) })

  const rangeText = ({ low, high }: { low: number; high: number }) =>
    `${formatNumber(low)}–${formatNumber(high)}`

  // The event's date is a calendar day at UTC midnight.
  const dayLabel = (daysBefore: number) =>
    formatLocalizedDate(new Date(new Date(props.event.date).getTime() - daysBefore * DAY_MS), {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC'
    })

  function stepText(step: RaceWeekStep) {
    const grams = step === 'carbs' ? fueling.value?.loadingCarbsPerDay : fueling.value?.mealCarbs
    if ((step === 'carbs' || step === 'breakfast') && grams) {
      return t.value(`race_plan_step_${step}_grams`, { grams: rangeText(grams) })
    }
    return t.value(`race_plan_step_${step}`)
  }

  let latestRequest = 0
  async function load() {
    const request = ++latestRequest
    isLoading.value = true
    failed.value = false
    try {
      const response = await fetchPage(`/api/events/${props.event.id}/race-plan`)
      if (request === latestRequest) plan.value = response.plan
    } catch (error) {
      if (import.meta.server) throw error
      if (request !== latestRequest) return
      console.error('Failed to load the race plan:', error)
      failed.value = true
    } finally {
      if (request === latestRequest) isLoading.value = false
    }
  }

  watch([() => props.event.id, () => props.event.updatedAt, today], load)
  await usePageLoad(stateKey, load)
</script>
