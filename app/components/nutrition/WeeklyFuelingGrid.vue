<template>
  <div>
    <div class="grid grid-cols-7 gap-1 sm:gap-2">
      <NuxtLink
        v-for="day in days"
        :key="day.date"
        :to="`/nutrition/${day.date}`"
        class="group flex flex-col items-center rounded-lg py-1 text-center transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary"
        :aria-label="dayLabel(day)"
        :aria-current="isToday(day.date) ? 'date' : undefined"
        @mouseenter="$emit('hover-day', day.date)"
        @mouseleave="$emit('hover-day', null)"
      >
        <span class="text-sm font-semibold tabular-nums text-highlighted">
          {{ day.carbsTarget }}
        </span>
        <span class="mt-1 flex h-16 w-full items-end justify-center">
          <span
            class="w-6 rounded-t-md sm:w-8"
            :class="isToday(day.date) ? 'bg-primary' : 'bg-accented'"
            :style="{ height: barHeight(day.carbsTarget) }"
          />
        </span>
        <span
          class="mt-1.5 text-xs"
          :class="isToday(day.date) ? 'font-semibold text-primary' : 'text-muted'"
        >
          {{ formatDay(day.date) }}
        </span>
        <UIcon :name="legendFor(day).icon" class="mt-1 size-4 text-muted" />
      </NuxtLink>
    </div>

    <div class="mt-3 flex flex-wrap gap-x-4 gap-y-1">
      <button
        v-for="item in legendItems"
        :key="item.key"
        type="button"
        class="inline-flex min-h-8 items-center gap-1.5 text-xs text-muted transition-colors hover:text-primary"
        @click="openLegendModal(item.key)"
      >
        <UIcon :name="item.icon" class="size-4" />
        {{ item.label }}
      </button>
    </div>
  </div>

  <UModal
    v-model:open="isLegendModalOpen"
    :ui="{
      content: 'sm:max-w-md z-[9999]',
      overlay: 'z-[9998]'
    }"
    :title="t('grid_modal_title')"
    :description="t('grid_modal_desc')"
  >
    <template #content>
      <div v-if="selectedLegend" class="p-6 space-y-5">
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-2">
            <UIcon :name="selectedLegend.icon" class="size-6" :class="selectedLegend.iconColor" />
            <h3 class="text-base font-semibold text-highlighted">
              {{ t('state_analysis_title', { state: selectedLegend.label }) }}
            </h3>
          </div>
        </div>

        <div class="bg-muted p-4 rounded-xl border border-default">
          <p class="text-xs font-medium text-muted mb-1">
            {{ t('what_it_means') }}
          </p>
          <p class="text-sm text-default leading-relaxed">
            {{ selectedLegend.meaning }}
          </p>
        </div>

        <div class="bg-muted p-4 rounded-xl border border-default">
          <p class="text-xs font-medium text-muted mb-1">
            {{ t('how_to_fuel') }}
          </p>
          <p class="text-sm text-default leading-relaxed">
            {{ selectedLegend.guidance }}
          </p>
        </div>

        <div class="bg-muted p-4 rounded-xl">
          <p class="text-xs font-semibold text-primary">
            {{ t('coach_note') }}
          </p>
          <p class="text-sm text-primary mt-1 leading-relaxed">
            {{ selectedLegend.note }}
          </p>
        </div>

        <UButton
          color="neutral"
          variant="outline"
          block
          class="font-semibold text-xs"
          @click="
            () => {
              isLegendModalOpen = false
            }
          "
        >
          {{ $t({ key: 'a11y_close', ns: 'common' }) }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { format, parseISO, isToday as isTodayFns } from 'date-fns'
  import { computed, ref } from 'vue'

  const { t } = useTranslate('nutrition')
  const { formatLocalizedDate } = useLocalizedDate()

  const props = defineProps<{
    days: Array<{
      date: string
      state: number
      label: string
      carbsTarget: number
      isRest: boolean
    }>
  }>()

  defineEmits(['hover-day'])

  type LegendKey = 'eco' | 'steady' | 'performance' | 'rest'

  type LegendInfo = {
    key: LegendKey
    label: string
    icon: string
    iconColor: string
    meaning: string
    guidance: string
    note: string
  }

  const legendItems = computed<LegendInfo[]>(() => [
    {
      key: 'eco',
      label: t.value('state_eco'),
      icon: 'i-ph-leaf-bold',
      iconColor: 'text-success',
      meaning: t.value('eco_meaning'),
      guidance: t.value('eco_guidance'),
      note: t.value('eco_note')
    },
    {
      key: 'steady',
      label: t.value('state_steady'),
      icon: 'i-ph-trend-up-bold',
      iconColor: 'text-info',
      meaning: t.value('steady_meaning'),
      guidance: t.value('steady_guidance'),
      note: t.value('steady_note')
    },
    {
      key: 'performance',
      label: t.value('state_performance'),
      icon: 'i-ph-fire-bold',
      iconColor: 'text-primary',
      meaning: t.value('performance_meaning'),
      guidance: t.value('performance_guidance'),
      note: t.value('performance_note')
    },
    {
      key: 'rest',
      label: t.value('rest_day'),
      icon: 'i-ph-coffee-bold',
      iconColor: 'text-warning',
      meaning: t.value('rest_meaning'),
      guidance: t.value('rest_guidance'),
      note: t.value('rest_note')
    }
  ])

  const isLegendModalOpen = ref(false)
  const selectedLegendKey = ref<LegendKey>('eco')

  const selectedLegend = computed(() =>
    legendItems.value.find((item) => item.key === selectedLegendKey.value)
  )

  function openLegendModal(key: LegendKey) {
    selectedLegendKey.value = key
    isLegendModalOpen.value = true
  }

  function formatDay(dateStr: string) {
    return formatLocalizedDate(parseISO(dateStr), { weekday: 'short' })
  }

  function isToday(dateStr: string) {
    return isTodayFns(parseISO(dateStr))
  }

  const maxCarbs = computed(() => Math.max(1, ...props.days.map((day) => day.carbsTarget)))
  const barHeight = (carbs: number) => `${Math.max(4, (carbs / maxCarbs.value) * 100)}%`

  function legendFor(day: { state: number; isRest: boolean }) {
    const key: LegendKey = day.isRest
      ? 'rest'
      : day.state === 3
        ? 'performance'
        : day.state === 2
          ? 'steady'
          : 'eco'
    return legendItems.value.find((item) => item.key === key)!
  }

  const dayLabel = (day: (typeof props.days)[number]) =>
    [
      formatLocalizedDate(parseISO(day.date), { weekday: 'long', month: 'long', day: 'numeric' }),
      t.value('grams_carbs', { grams: day.carbsTarget }),
      legendFor(day).label
    ].join(', ')
</script>
