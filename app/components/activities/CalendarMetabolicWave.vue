<template>
  <div v-if="isShown" data-testid="calendar-energy" class="col-span-8 grid grid-cols-subgrid">
    <div class="flex flex-col justify-center bg-default px-2.5 text-2xs leading-tight text-muted">
      <span class="font-medium">{{ t('metabolic_title') }}</span>
      <span v-if="basis" class="truncate">{{ basis }}</span>
    </div>

    <UTooltip
      v-for="day in days"
      :key="day.dateKey"
      :text="day.description"
      :disabled="!day.energy"
      :content="{ side: 'top' }"
      :ui="{ content: 'h-auto max-w-64 py-1.5', text: 'whitespace-normal' }"
    >
      <div
        class="relative h-11 cursor-pointer transition-colors hover:bg-muted"
        :class="day.isOtherMonth ? 'bg-muted' : 'bg-default'"
        data-mouse-shortcut
        :role="day.energy ? 'img' : undefined"
        :aria-label="day.energy ? `${dayName(day.date)}: ${day.description}` : undefined"
        @click="$emit('day-click', day.date)"
      >
        <svg
          v-if="day.energy"
          class="absolute inset-0 size-full"
          preserveAspectRatio="none"
          viewBox="0 0 100 100"
          aria-hidden="true"
        >
          <path :d="area(day.energy.points)" class="fill-data-blue/10" />
          <path
            v-for="part in ['past', 'future'] as const"
            :key="part"
            :d="line(day[part])"
            class="fill-none stroke-data-blue"
            stroke-width="1.5"
            stroke-linejoin="round"
            :stroke-dasharray="part === 'future' ? '3 3' : undefined"
            vector-effect="non-scaling-stroke"
          />
        </svg>

        <!-- The lowest point is the news of a day. Its end is close to its start. -->
        <template v-if="day.energy && day.isNotable">
          <span
            class="absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-(--ui-bg)"
            :class="isLow(day.energy.lowest.level) ? 'bg-data-red' : 'bg-data-blue'"
            :style="{
              left: `${Math.max(2, Math.min(98, day.energy.lowest.x))}%`,
              top: `${y(day.energy.lowest.level)}%`
            }"
          />
          <span
            class="absolute text-2xs font-medium leading-none tabular-nums"
            :class="isLow(day.energy.lowest.level) ? 'text-error' : 'text-toned'"
            :style="labelPosition(day.energy.lowest)"
          >
            {{ day.energy.lowest.level }}%
          </span>
        </template>
      </div>
    </UTooltip>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { useIntervalFn, useNow } from '@vueuse/core'
  import type { CalendarActivity } from '~/types/calendar'
  import {
    energyScaleFloor,
    toEnergyDay,
    type EnergyDay,
    type WaveDay,
    type WavePoint
  } from '~/utils/energy-strip'

  /** The energy stores of a week, drawn under its days. Nothing at all for a week that says nothing. */
  const props = defineProps<{
    week: { date: Date; isOtherMonth?: boolean; activities?: CalendarActivity[] }[]
    /** Of the whole month, so that every week has the same scale. */
    points?: WavePoint[]
    waveDays?: WaveDay[]
    status?: 'idle' | 'pending' | 'success' | 'error'
  }>()

  defineEmits<{ 'day-click': [date: Date] }>()

  const { t } = useTranslate('activities')
  const { formatDateUTC, formatTime } = useFormat()

  /** Below this the server advises to eat soon. */
  const LOW_LEVEL = 35
  const isLow = (level: number) => level <= LOW_LEVEL

  const floor = computed(() => energyScaleFloor(props.points ?? []))
  const now = useNow({ scheduler: (cb) => useIntervalFn(cb, 60_000) })

  const days = computed(() =>
    props.week.map(({ date, isOtherMonth }) => {
      const dateKey = date.toISOString().slice(0, 10)
      const info = props.waveDays?.find((day) => day.dateKey === dateKey)
      const energy = toEnergyDay((props.points ?? []).filter((point) => point.dateKey === dateKey))
      const points = energy?.points ?? []
      const past = points.filter((point) => point.timestamp <= now.value.getTime())
      return {
        date,
        dateKey,
        isOtherMonth,
        energy,
        intake: info?.intake,
        isNotable: Boolean(
          info && (info.hasWorkout || info.intake === 'logged' || info.intake === 'partial')
        ),
        past,
        // Starts where the line so far ends
        future: points.slice(Math.max(0, past.length - 1)),
        description: energy ? describe(energy, info?.intake) : ''
      }
    })
  )

  const notableDays = computed(() => days.value.filter((day) => day.isNotable))

  /** Keeps the row while it loads, so that the days below don't move, and says when that fails. */
  const isShown = computed(
    () =>
      notableDays.value.length > 0 ||
      ((props.status === 'pending' || props.status === 'error') &&
        props.week.some((day) =>
          day.activities?.some(({ source }) => source === 'completed' || source === 'planned')
        ))
  )

  /** Says how far the numbers of the week can be trusted. */
  const basis = computed(() => {
    if (props.status === 'error') return t.value('metabolic_failed')
    const all = (intake: WaveDay['intake']) =>
      notableDays.value.every((day) => day.intake === intake)
    if (all('logged')) return ''
    return all('projected') ? t.value('metabolic_forecast') : t.value('metabolic_estimated')
  })

  function describe({ lowest }: EnergyDay, intake?: WaveDay['intake']) {
    const parts = [
      t.value('metabolic_lowest', { level: `${lowest.level}%`, time: formatTime(lowest.time) })
    ]
    if (isLow(lowest.level)) parts.push(t.value('metabolic_low_fuel'))
    // What is still to come rests on the plan, whatever was logged so far
    const basis = lowest.timestamp > now.value.getTime() ? 'projected' : intake
    if (basis) parts.push(t.value(`metabolic_from_${basis}`))
    return parts.join(' ')
  }

  const dayName = (date: Date) => `${t.value('metabolic_title')}, ${formatDateUTC(date, 'PPPP')}`

  /** Leaves room for the line at both edges. */
  const y = (level: number) => 10 + ((100 - level) / (100 - floor.value)) * 80

  const line = (points: EnergyDay['points']) =>
    points.length > 1
      ? `M ${points.map((point) => `${point.x.toFixed(1)},${y(point.level).toFixed(1)}`).join(' L ')}`
      : ''

  const area = (points: EnergyDay['points']) =>
    `${line(points)} L ${points.at(-1)?.x ?? 100},100 L 0,100 Z`

  /**
   * Under the point. Close to the bottom there is no room for that, so it goes above on the right,
   * as the line falls to the point steeply and leaves it slowly, or beside it at the end of a day.
   */
  function labelPosition({ x, level }: EnergyDay['lowest']) {
    const top = y(level)
    if (top > 55) {
      return x < 65
        ? { left: `calc(${x}% + 2px)`, bottom: `calc(${100 - top}% + 5px)` }
        : { right: `calc(${100 - x}% + 6px)`, bottom: `max(2px, calc(${100 - top}% - 4px))` }
    }
    return {
      left: `${Math.max(12, Math.min(88, x))}%`,
      transform: 'translateX(-50%)',
      top: `calc(${top}% + 5px)`
    }
  }
</script>
