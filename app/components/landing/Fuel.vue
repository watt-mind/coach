<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import {
    carbTarget,
    glycogenAt,
    MEAL_GRAMS,
    MEAL_HOURS,
    NOW_HOUR,
    RIDE_HOURS,
    type SessionKey
  } from '~/utils/landing-example'

  const props = defineProps<{ session: SessionKey }>()
  const { t } = useTranslate('landing')

  // The visitor can compare the target of today's session with the planned one.
  const comparePlanned = ref(false)
  watch(
    () => props.session,
    () => {
      comparePlanned.value = false
    }
  )
  const shown = computed<SessionKey>(() => (comparePlanned.value ? 'full' : props.session))
  const lessThanPlanned = computed(() => carbTarget('full') - carbTarget(shown.value))
  const rideColor = computed(() =>
    shown.value === 'easy' ? 'var(--effort-easy)' : 'var(--effort-max)'
  )

  const clock = (hour: number) => `${Math.floor(hour)}:${hour % 1 ? '30' : '00'}`
  const x = (hour: number) => 60 + (hour - 6) * (1240 / 16)
  const y = (percent: number) => 300 - percent * 2.6

  function line(from: number, to: number) {
    const points: string[] = []
    for (let hour = from; hour <= to + 1e-9; hour += 0.1) {
      points.push(`${x(hour).toFixed(1)} ${y(glycogenAt(hour, shown.value)).toFixed(1)}`)
    }
    return `M${points.join('L')}`
  }

  const chart = computed(() => ({
    past: line(6, NOW_HOUR),
    coming: line(NOW_HOUR, 22),
    now: Math.round(glycogenAt(NOW_HOUR, shown.value)),
    afterRide: Math.round(glycogenAt(RIDE_HOURS[1], shown.value))
  }))
  const meals = computed(() =>
    MEAL_HOURS.map((hour, i) => ({
      name: t.value(`fuel_meal_${i + 1}`),
      hour,
      time: clock(hour),
      grams: `${MEAL_GRAMS[shown.value][i]} ${t.value('grams')}`,
      logged: i < 2,
      status: t.value(i < 2 ? 'fuel_logged' : 'fuel_suggested'),
      level: glycogenAt(hour, shown.value),
      anchor: i ? ('middle' as const) : ('start' as const)
    }))
  )
</script>

<template>
  <section class="public-section bg-default">
    <div class="public-wrap">
      <div class="top">
        <div class="flex-[1_1_420px]">
          <h2 class="landing-heading">{{ t('fuel_title') }}</h2>
          <p class="public-lead mt-4.5 max-w-[44ch]">
            {{ t(session === 'full' ? 'fuel_text_planned' : 'fuel_text_changed') }}
          </p>
          <fieldset v-if="session !== 'full'" class="compare">
            <legend class="sr-only">{{ t('fuel_target') }}</legend>
            <label>
              <input v-model="comparePlanned" type="radio" name="landing-fuel" :value="false" />
              {{ t('today') }}: {{ t(`session_${session}`) }}
            </label>
            <label>
              <input v-model="comparePlanned" type="radio" name="landing-fuel" :value="true" />
              {{ t('planned') }}: {{ t('session_full') }}
            </label>
          </fieldset>
        </div>
        <div aria-live="polite">
          <p class="target">
            {{ carbTarget(shown) }}<small>&nbsp;{{ t('grams') }}</small>
          </p>
          <p class="mt-2.5 text-[17px] text-muted">{{ t('fuel_target') }}</p>
          <p v-if="lessThanPlanned" class="text-[17px] font-semibold text-highlighted">
            {{ t('fuel_less', { amount: lessThanPlanned }) }}
          </p>
        </div>
      </div>

      <svg
        class="day-chart"
        viewBox="0 0 1300 392"
        role="img"
        :aria-label="`${t('fuel_stores')}: ${chart.now}% (${t('fuel_now')}), ${chart.afterRide}% ${t('fuel_after')}`"
      >
        <path :d="`${chart.past}L${x(NOW_HOUR)} 300L60 300Z`" fill="var(--usual-range)" />
        <g v-for="percent in [0, 50, 100]" :key="percent">
          <path :d="`M60 ${y(percent)}H1300`" stroke="var(--ui-border)" />
          <text class="quiet" x="48" :y="y(percent) + 5" text-anchor="end">{{ percent }}%</text>
        </g>
        <text class="quiet" x="60" :y="y(100) - 14">{{ t('fuel_stores') }}</text>
        <rect
          :x="x(RIDE_HOURS[0])"
          :y="y(100)"
          :width="x(RIDE_HOURS[1]) - x(RIDE_HOURS[0])"
          height="260"
          :fill="rideColor"
          opacity=".24"
        />
        <text class="strong" :x="x(18)" :y="y(100) - 14" text-anchor="middle">
          {{ t(`session_${shown}`) }}
        </text>
        <path :d="chart.past" fill="none" stroke="var(--ui-primary)" stroke-width="5" />
        <path
          :d="chart.coming"
          fill="none"
          stroke="var(--ui-primary)"
          stroke-width="4"
          stroke-dasharray="3 9"
          stroke-linecap="round"
        />
        <path
          :d="`M${x(NOW_HOUR)} ${y(100)}V300`"
          stroke="var(--ui-text-highlighted)"
          stroke-width="1.5"
        />
        <text class="strong" :x="x(NOW_HOUR) + 9" :y="y(100) + 20">{{ t('fuel_now') }}</text>
        <circle
          :cx="x(NOW_HOUR)"
          :cy="y(chart.now)"
          r="8"
          fill="var(--ui-bg)"
          stroke="var(--ui-primary)"
          stroke-width="4"
        />
        <text class="strong" :x="x(NOW_HOUR) + 16" :y="y(chart.now) + 30">{{ chart.now }}%</text>
        <text class="strong" :x="x(RIDE_HOURS[1]) + 10" :y="y(chart.afterRide) + 28">
          {{ chart.afterRide }}% {{ t('fuel_after') }}
        </text>
        <g v-for="meal in meals" :key="meal.hour" :text-anchor="meal.anchor">
          <path
            :d="`M${x(meal.hour)} ${y(meal.level)}V318`"
            stroke="var(--ui-text-muted)"
            :stroke-dasharray="meal.logged ? 'none' : '2 5'"
          />
          <circle
            :cx="x(meal.hour)"
            :cy="y(meal.level)"
            r="6"
            :fill="meal.logged ? 'var(--ui-primary)' : 'var(--ui-bg)'"
            stroke="var(--ui-primary)"
            stroke-width="3"
          />
          <text class="strong" :x="x(meal.hour)" y="340">{{ meal.grams }}</text>
          <text :x="x(meal.hour)" y="362">{{ meal.name }}</text>
          <text class="quiet" :x="x(meal.hour)" y="384">{{ meal.time }} · {{ meal.status }}</text>
        </g>
      </svg>

      <ul class="day-list">
        <template v-for="(meal, i) in meals" :key="meal.hour">
          <li v-if="i === 2" class="now">{{ t('fuel_now') }}</li>
          <li v-if="i === 3">
            <span>{{ clock(RIDE_HOURS[0]) }}</span>
            <b>{{ t(`session_${shown}`) }}</b>
            <span />
            <small>{{ t('fuel_stores') }}: {{ chart.afterRide }}% {{ t('fuel_after') }}</small>
            <div class="level"><i :style="{ width: `${chart.afterRide}%` }" /></div>
          </li>
          <li>
            <span>{{ meal.time }}</span>
            <b>{{ meal.name }}</b>
            <span class="font-semibold">{{ meal.grams }}</span>
            <small>{{ meal.status }}</small>
          </li>
        </template>
      </ul>
      <p class="mt-5.5 text-[15px] text-muted">{{ t('fuel_estimate') }}</p>
    </div>
  </section>
</template>

<style scoped>
  .top {
    display: flex;
    flex-wrap: wrap;
    gap: 32px 64px;
    align-items: end;
    justify-content: space-between;
  }
  .target {
    font-size: clamp(64px, 8.6vw, 132px);
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    line-height: 0.9;
    letter-spacing: -0.06em;
    color: var(--ui-text-highlighted);
  }
  .target small {
    font-size: 0.42em;
    letter-spacing: -0.03em;
  }
  .compare {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    min-width: 0;
    margin-top: 22px;
  }
  .compare label {
    position: relative;
    display: flex;
    align-items: center;
    min-height: 48px;
    padding: 8px 18px;
    font-size: 16px;
    font-weight: 600;
    cursor: pointer;
    border: 1.5px solid var(--ui-text-muted);
    border-radius: 8px;
  }
  .compare label:has(:checked) {
    color: var(--ui-bg);
    background: var(--ui-primary);
    border-color: var(--ui-primary);
  }
  .compare label:has(:focus-visible) {
    outline: 3px solid var(--ui-primary);
    outline-offset: 3px;
  }
  .compare input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    cursor: pointer;
    opacity: 0;
  }
  .day-chart {
    display: block;
    width: 100%;
    height: auto;
    margin-top: 40px;
    overflow: visible;
  }
  text {
    font-size: 15px;
    font-weight: 500;
    fill: var(--ui-text-highlighted);
  }
  .quiet {
    font-weight: 400;
    fill: var(--ui-text-muted);
  }
  .strong {
    font-size: 16px;
    font-weight: 650;
    paint-order: stroke;
    stroke: var(--ui-bg);
    stroke-width: 6px;
  }
  .day-list {
    display: none;
  }
  @media (max-width: 899px) {
    .compare label {
      flex: 1 1 100%;
    }
    .day-chart {
      display: none;
    }
    .day-list {
      display: block;
      margin-top: 28px;
    }
    .day-list li {
      display: grid;
      grid-template-columns: 52px minmax(0, 1fr) auto;
      gap: 2px 14px;
      align-items: baseline;
      padding: 12px 0;
      font-variant-numeric: tabular-nums;
      border-top: 1px solid var(--ui-border);
    }
    .day-list b {
      font-weight: 600;
      color: var(--ui-text-highlighted);
    }
    .day-list small {
      grid-column: 2 / 4;
      font-size: 15px;
      color: var(--ui-text-muted);
    }
    .day-list .now {
      display: block;
      padding: 8px 0;
      font-weight: 650;
      color: var(--ui-primary);
      border-top: 2px solid var(--ui-primary);
    }
    .level {
      grid-column: 2 / 4;
      height: 12px;
      margin-top: 7px;
      background: var(--usual-range);
    }
    .level i {
      display: block;
      height: 100%;
      background: var(--effort-easy);
    }
  }
</style>
