<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { getAnalysisStatusColor } from '~/utils/analysis-status'
  import { analysisTextHtml, plainAnalysisText } from '~/utils/analysis-text'
  import { upperFirst } from '~/utils/enum-label'
  import { useEnumLabel } from '~/composables/useEnumLabel'

  const props = defineProps<{ analysis: any }>()

  const { t } = useTranslate('workout')
  const { enumLabel } = useEnumLabel()

  const lists = computed(() =>
    [
      {
        key: 'strengths',
        title: t.value('detail_performance_strengths'),
        items: props.analysis.strengths,
        icon: 'i-ph-check-bold',
        color: 'text-success'
      },
      {
        key: 'weaknesses',
        title: t.value('detail_technical_limitors'),
        items: props.analysis.weaknesses,
        icon: 'i-ph-trend-up-bold',
        color: 'text-warning'
      }
    ].filter(({ items }) => items?.length)
  )

  function priorityColor(priority: string): 'error' | 'warning' | 'neutral' {
    const colors: Record<string, 'error' | 'warning'> = { high: 'error', medium: 'warning' }
    return colors[priority.toLowerCase()] ?? 'neutral'
  }
</script>

<template>
  <div class="space-y-6">
    <div v-if="analysis.sections?.length" class="grid gap-x-10 gap-y-6 md:grid-cols-2">
      <section v-for="(section, index) in analysis.sections" :key="index">
        <div class="flex items-center gap-2">
          <h3 class="text-sm font-semibold text-highlighted">{{ section.title }}</h3>
          <UBadge :color="getAnalysisStatusColor(section.status)" variant="subtle" size="sm">
            {{ enumLabel(section.status) || upperFirst(section.status_label || '') }}
          </UBadge>
        </div>
        <ul class="mt-2 space-y-1.5">
          <!-- eslint-disable vue/no-v-html -- escaped in analysisTextHtml -->
          <li
            v-for="(point, pointIndex) in section.analysis_points"
            :key="pointIndex"
            class="text-sm leading-relaxed text-toned"
            v-html="analysisTextHtml(point)"
          />
          <!-- eslint-enable vue/no-v-html -->
        </ul>
      </section>
    </div>

    <section v-if="analysis.recommendations?.length" class="border-t border-default pt-5">
      <h3 class="text-base font-semibold text-highlighted">
        {{ t('detail_command_corrections') }}
      </h3>
      <ul class="mt-3 space-y-4">
        <li v-for="(item, index) in analysis.recommendations" :key="index">
          <div class="flex items-center gap-2">
            <span class="text-sm font-medium text-highlighted">{{ item.title }}</span>
            <UBadge
              v-if="item.priority"
              :color="priorityColor(item.priority)"
              variant="subtle"
              size="sm"
            >
              {{ enumLabel(item.priority) }}
            </UBadge>
          </div>
          <p class="mt-0.5 max-w-prose whitespace-pre-wrap text-sm leading-relaxed text-toned">
            {{ plainAnalysisText(item.description) }}
          </p>
        </li>
      </ul>
    </section>

    <div
      v-if="lists.length"
      class="grid gap-x-10 gap-y-6 border-t border-default pt-5 md:grid-cols-2"
    >
      <section v-for="list in lists" :key="list.key">
        <h3 class="text-sm font-semibold text-highlighted">{{ list.title }}</h3>
        <ul class="mt-2 space-y-1.5">
          <li
            v-for="(item, index) in list.items"
            :key="index"
            class="flex items-start gap-2 text-sm text-toned"
          >
            <UIcon :name="list.icon" class="mt-0.5 size-4 shrink-0" :class="list.color" />
            <span>{{ plainAnalysisText(item) }}</span>
          </li>
        </ul>
      </section>
    </div>
  </div>
</template>
