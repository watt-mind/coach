<template>
  <div
    v-if="summaryItems.length > 0"
    class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 items-start"
  >
    <UCard
      v-for="cat in summaryItems"
      :key="cat.id"
      class="rounded-xl cursor-pointer group relative min-h-[132px]"
      :ui="{
        root: 'overflow-visible',
        body: 'p-4 flex flex-col gap-2'
      }"
      @click="
        () => {
          void navigateTo('/performance/bests')
        }
      "
    >
      <div
        class="absolute top-4 right-4 flex flex-col items-end gap-1 opacity-0 translate-y-1 pointer-events-none group-hover:opacity-100 group-hover:translate-y-0 transition-all duration-300"
      >
        <span class="text-xs font-semibold text-primary-500 text-right">{{
          t('bests_summary_hall')
        }}</span>
        <div
          class="w-7 h-7 rounded-full bg-primary-500 flex items-center justify-center text-white shadow-sm"
        >
          <UIcon name="i-heroicons-arrow-right" class="w-3.5 h-3.5" />
        </div>
      </div>

      <div v-if="cat.pb" class="space-y-1">
        <div class="flex items-center gap-2">
          <div class="text-xs font-medium text-muted">
            {{ formatType(cat.pb.type) }}
          </div>
          <div
            v-if="isRecent(cat.pb.date)"
            class="w-2.5 h-2.5 rounded-full bg-amber-400 animate-pulse"
          />
        </div>
        <div class="flex items-baseline gap-2 min-w-0 pr-14">
          <span
            class="text-3xl font-bold text-highlighted tabular-nums tracking-tight leading-none"
          >
            {{ formatValue(cat.pb) }}
          </span>
          <span v-if="cat.pb.unit !== 's'" class="text-sm font-semibold text-muted">{{
            cat.pb.unit === 'm' ? elevationUnit : cat.pb.unit
          }}</span>
        </div>
      </div>
    </UCard>

    <!-- Link Card to Full Trophy Case -->
    <UCard
      class="rounded-xl border-dashed group hover:border-primary-500/50 transition-all duration-500 cursor-pointer text-center min-h-[132px]"
      :ui="{ root: 'overflow-visible', body: 'p-4 h-full flex items-center gap-3' }"
      @click="
        () => {
          void navigateTo('/performance/bests')
        }
      "
    >
      <div
        class="w-10 h-10 rounded-xl bg-elevated border border-default flex items-center justify-center shrink-0 group-hover:scale-110 group-hover:border-primary-500/30 transition-all duration-500"
      >
        <UIcon
          name="i-heroicons-trophy"
          class="w-5 h-5 text-muted group-hover:text-primary-500 transition-colors"
        />
      </div>
      <div class="min-w-0 text-left">
        <div class="text-xs font-medium text-muted">
          {{ t('bests_summary_explore') }}
        </div>
        <span class="block text-sm font-semibold text-highlighted">{{
          t('bests_summary_full_case')
        }}</span>
      </div>
      <UIcon
        name="i-heroicons-arrow-right"
        class="w-4 h-4 text-primary-500 ml-auto shrink-0 group-hover:translate-x-0.5 transition-transform duration-300"
      />
    </UCard>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('performance')

  const { elevationUnit, elevationValue } = useDistanceUnits()
  const props = defineProps<{
    personalBests: any[]
  }>()

  const categories = computed(() => [
    { id: 'RUN', label: t.value('bests_summary_running') },
    { id: 'CYCLE', label: t.value('bests_summary_cycling') },
    { id: 'SWIM', label: t.value('bests_summary_swimming') }
  ])

  const summaryItems = computed(() => {
    if (!props.personalBests?.length) return []

    return categories.value
      .map((cat) => {
        const pbs = props.personalBests.filter((pb) => pb.category === cat.id)
        if (!pbs.length) return null

        let bestPb = null
        if (cat.id === 'RUN') {
          bestPb =
            pbs.find((p) => p.type === 'RUN_5K') || pbs.find((p) => p.type === 'RUN_1K') || pbs[0]
        } else if (cat.id === 'CYCLE') {
          bestPb =
            pbs.find((p) => p.type === 'POWER_20M') ||
            pbs.find((p) => p.type === 'POWER_60M') ||
            pbs[0]
        } else {
          bestPb = pbs[0]
        }

        return {
          ...cat,
          pb: bestPb
        }
      })
      .filter(Boolean) as any[]
  })

  function isRecent(date: string | Date) {
    const d = new Date(date)
    const thirtyDaysAgo = new Date()
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30)
    return d > thirtyDaysAgo
  }

  function formatValue(pb: any) {
    if (pb.unit === 'm') return `${elevationValue(pb.value)}`
    if (pb.unit === 's') {
      const mins = Math.floor(pb.value / 60)
      const secs = Math.floor(pb.value % 60)
      return `${mins}:${secs.toString().padStart(2, '0')}`
    }
    return `${Math.round(pb.value)}`
  }

  function formatType(type: string) {
    return type
      .replace(/_/g, ' ')
      .replace('RUN ', '')
      .replace(/POWER (.*)/, (_, value) => t.value('bests_summary_peak', { value }))
      .replace('ELEVATION GAIN', t.value('bests_summary_max_climb'))
  }
</script>
