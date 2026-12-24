<template>
  <UiFold :title="title" :summary="summary" :section-id="sectionId">
    <div v-if="loading" class="flex justify-center py-12">
      <UIcon name="i-ph-circle-notch-bold" class="size-8 animate-spin text-muted" />
    </div>
    <div v-else class="space-y-6">
      <PerformanceScoreRows :rows="rows" @select="$emit('select', $event)" />
      <div class="grid grid-cols-1 gap-6 border-t border-default pt-4 lg:grid-cols-3">
        <PerformanceScoreTrajectoryCard
          class="lg:col-span-2"
          :title="trendTitle"
          :data="data"
          :type="type"
          :settings="settings"
          @settings="$emit('settings')"
        />
        <div>
          <h3 class="text-sm font-semibold text-highlighted">{{ balanceTitle }}</h3>
          <div class="h-[320px]">
            <ClientOnly>
              <RadarChart :scores="scores" :type="type" />
            </ClientOnly>
          </div>
        </div>
      </div>
    </div>
  </UiFold>
</template>

<script setup lang="ts">
  import PerformanceScoreRows from '~/components/performance/PerformanceScoreRows.vue'
  import PerformanceScoreTrajectoryCard from '~/components/performance/PerformanceScoreTrajectoryCard.vue'

  defineProps<{
    title: string
    summary?: string
    sectionId: string
    loading: boolean
    type: 'workout' | 'nutrition'
    rows: Array<{ key: string; title: string; score?: number | null; clickable?: boolean }>
    scores: Record<string, number | null | undefined>
    data: any[]
    settings: any
    trendTitle: string
    balanceTitle: string
  }>()

  defineEmits<{ select: [key: string]; settings: [] }>()
</script>
