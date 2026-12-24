<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import {
    ANALYTICS_PRESET_CATEGORIES,
    type AnalyticsPresetCategory,
    type AnalyticsSystemPreset
  } from '~/utils/analytics-presets'

  const { t } = useTranslate('analytics')
  const { presetText, categoryText } = usePresetText()
  const props = defineProps<{
    leftRailTab: 'roster' | 'library'
    athleteSearch: string
    widgetSearch: string
    activeCategory: 'all' | AnalyticsPresetCategory
    rosterMode: 'single' | 'compare'
    loadingAthletes: boolean
    filteredAthletes: any[]
    selectedAthleteIds: string[]
    groupedSystemWidgets: any[]
    filteredCustomWidgets: any[]
    selectedWidgetId?: string
  }>()

  const emit = defineEmits<{
    'update:leftRailTab': [value: 'roster' | 'library']
    'update:athleteSearch': [value: string]
    'update:widgetSearch': [value: string]
    'update:activeCategory': [value: 'all' | AnalyticsPresetCategory]
    'update:rosterMode': [value: 'single' | 'compare']
    selectSingleAthlete: [athleteId: string | null]
    toggleCompareAthlete: [athleteId: string]
    selectWidget: [widget: any]
  }>()

  // The English fallback is stored with a pinned widget; only the shown text is translated.
  function widgetDescription(widget: any) {
    return widget.description === 'Custom visualization'
      ? t.value('custom_visualization')
      : presetText(widget.description)
  }

  function widgetIcon(widget: { visualType?: string; type?: string }) {
    switch (widget.visualType || widget.type) {
      case 'scatter':
        return 'i-ph-chart-scatter-bold'
      case 'heatmap':
        return 'i-ph-squares-four-bold'
      case 'combo':
        return 'i-ph-chart-bar-bold'
      case 'stackedBar':
      case 'horizontalBar':
      case 'bar':
        return 'i-ph-chart-bar-bold'
      default:
        return 'i-ph-chart-line-up-bold'
    }
  }

  function audienceLabel(widget: Pick<AnalyticsSystemPreset, 'audience'> | any) {
    if (widget.isCustom) return t.value('custom')
    if (widget.audience === 'coach') return t.value('coach')
    if (widget.audience === 'athlete') return t.value('athlete')
    return t.value('athlete_coach')
  }
</script>

<template>
  <div class="space-y-3 p-3">
    <div class="inline-flex w-full items-center rounded-xl border border-default bg-muted p-1">
      <UButton
        size="sm"
        color="neutral"
        :variant="leftRailTab === 'roster' ? 'outline' : 'ghost'"
        :aria-pressed="leftRailTab === 'roster'"
        class="flex-1"
        @click="
          () => {
            void emit('update:leftRailTab', 'roster')
          }
        "
      >
        {{ t('roster') }}
      </UButton>
      <UButton
        size="sm"
        color="neutral"
        :variant="leftRailTab === 'library' ? 'outline' : 'ghost'"
        :aria-pressed="leftRailTab === 'library'"
        class="flex-1"
        @click="
          () => {
            void emit('update:leftRailTab', 'library')
          }
        "
      >
        {{ t('library') }}
      </UButton>
    </div>

    <div v-if="leftRailTab === 'roster'" class="space-y-2">
      <div class="text-xs font-medium text-muted">
        {{ t('athlete_roster') }}
      </div>
      <div class="flex items-center gap-2">
        <UInput
          :model-value="athleteSearch"
          icon="i-ph-magnifying-glass-bold"
          :placeholder="t('search_athletes')"
          :aria-label="t('search_athletes')"
          size="sm"
          class="flex-1"
          @update:model-value="emit('update:athleteSearch', $event)"
        />
        <div class="inline-flex items-center gap-1 rounded-full border border-default bg-muted p-1">
          <UButton
            size="xs"
            color="neutral"
            :variant="rosterMode === 'single' ? 'soft' : 'ghost'"
            :aria-pressed="rosterMode === 'single'"
            class="rounded-full px-3"
            icon="i-ph-user-bold"
            @click="
              () => {
                void emit('update:rosterMode', 'single')
              }
            "
          >
            {{ t('single') }}
          </UButton>
          <UButton
            size="xs"
            color="neutral"
            :variant="rosterMode === 'compare' ? 'soft' : 'ghost'"
            :aria-pressed="rosterMode === 'compare'"
            class="rounded-full px-3"
            icon="i-ph-users-bold"
            @click="
              () => {
                void emit('update:rosterMode', 'compare')
              }
            "
          >
            {{ t('compare') }}
          </UButton>
        </div>
      </div>
    </div>

    <div
      v-if="leftRailTab === 'roster'"
      class="max-h-[calc(100vh-220px)] space-y-2 overflow-y-auto pr-1"
    >
      <button
        class="w-full rounded-lg p-3 text-left transition-colors"
        :class="selectedAthleteIds.length === 0 ? 'bg-primary/10' : 'hover:bg-muted'"
        :aria-pressed="selectedAthleteIds.length === 0"
        @click="
          () => {
            void emit('selectSingleAthlete', null)
          }
        "
      >
        <div class="flex items-center gap-3">
          <UAvatar icon="i-ph-user-bold" size="md" />
          <div class="min-w-0 flex-1">
            <div class="truncate font-semibold text-highlighted">{{ t('my_personal_data') }}</div>
            <div class="text-xs text-muted">{{ t('selector_self_hint') }}</div>
          </div>
        </div>
      </button>

      <div v-if="loadingAthletes" class="space-y-2">
        <USkeleton v-for="i in 3" :key="i" class="h-20 rounded-xl" />
      </div>

      <div
        v-else-if="filteredAthletes.length === 0"
        class="rounded-xl border border-dashed border-default bg-default p-4 text-sm text-muted"
      >
        {{ t('selector_no_athletes') }}
      </div>

      <button
        v-for="rel in filteredAthletes"
        :key="rel.athleteId"
        class="w-full rounded-lg p-3 text-left transition-colors"
        :class="selectedAthleteIds.includes(rel.athleteId) ? 'bg-primary/10' : 'hover:bg-muted'"
        :aria-pressed="selectedAthleteIds.includes(rel.athleteId)"
        @click="
          () => {
            rosterMode === 'compare'
              ? emit('toggleCompareAthlete', rel.athleteId)
              : emit('selectSingleAthlete', rel.athleteId)
          }
        "
      >
        <div class="flex items-center gap-3">
          <UAvatar :src="rel.athlete.image" :alt="rel.athlete.name" size="md" />
          <div class="min-w-0 flex-1">
            <div class="truncate font-semibold text-highlighted">{{ rel.athlete.name }}</div>
            <div class="text-xs text-muted">{{ rel.athlete.email }}</div>
          </div>
          <UIcon
            v-if="rosterMode === 'compare' && selectedAthleteIds.includes(rel.athleteId)"
            name="i-ph-check-bold"
            class="h-4 w-4 text-primary"
          />
        </div>
      </button>
    </div>

    <div v-if="leftRailTab === 'library'" class="space-y-3">
      <div class="space-y-1">
        <div class="text-xs font-medium text-muted">
          {{ t('chart_library') }}
        </div>
        <UInput
          :model-value="widgetSearch"
          icon="i-ph-magnifying-glass-bold"
          :placeholder="t('search_charts')"
          :aria-label="t('search_charts')"
          size="sm"
          @update:model-value="emit('update:widgetSearch', $event)"
        />
      </div>

      <div class="flex flex-wrap gap-2">
        <UButton
          size="xs"
          :color="activeCategory === 'all' ? 'primary' : 'neutral'"
          :variant="activeCategory === 'all' ? 'soft' : 'outline'"
          :aria-pressed="activeCategory === 'all'"
          class="rounded-full"
          @click="
            () => {
              void emit('update:activeCategory', 'all')
            }
          "
        >
          {{ t('all') }}
        </UButton>
        <UButton
          v-for="category in ANALYTICS_PRESET_CATEGORIES"
          :key="category.value"
          size="xs"
          :color="activeCategory === category.value ? 'primary' : 'neutral'"
          :variant="activeCategory === category.value ? 'soft' : 'outline'"
          :aria-pressed="activeCategory === category.value"
          class="rounded-full"
          @click="
            () => {
              void emit('update:activeCategory', category.value)
            }
          "
        >
          {{ categoryText(category) }}
        </UButton>
      </div>
    </div>

    <div
      v-if="leftRailTab === 'library'"
      class="max-h-[calc(100vh-260px)] space-y-4 overflow-y-auto pr-1"
    >
      <div v-for="group in groupedSystemWidgets" :key="group.value" class="space-y-2">
        <div class="flex items-center justify-between px-1">
          <div class="text-xs font-medium capitalize text-muted">
            {{ categoryText(group) }}
          </div>
          <div class="text-xs font-medium text-muted">
            {{ group.widgets.length }}
          </div>
        </div>

        <button
          v-for="widget in group.widgets"
          :key="widget.id"
          class="w-full rounded-lg p-3 text-left transition-colors"
          :class="selectedWidgetId === widget.id ? 'bg-primary/10' : 'hover:bg-muted'"
          :aria-pressed="selectedWidgetId === widget.id"
          @click="
            () => {
              void emit('selectWidget', widget)
            }
          "
        >
          <div class="flex items-start gap-3">
            <UIcon :name="widgetIcon(widget)" class="size-5 shrink-0 text-muted" />
            <div class="min-w-0 flex-1 space-y-1">
              <div class="truncate font-semibold text-highlighted">
                {{ presetText(widget.name) }}
              </div>
              <p class="line-clamp-2 text-xs text-muted">
                {{ presetText(widget.description) }}
              </p>
              <div class="flex flex-wrap gap-1 pt-1">
                <UBadge v-if="widget.flagship" color="warning" variant="soft" size="xs">
                  {{ t('flagship') }}
                </UBadge>
                <UBadge color="primary" variant="soft" size="xs">{{ categoryText(group) }}</UBadge>
                <UBadge color="neutral" variant="outline" size="xs">{{ widget.visualType }}</UBadge>
                <UBadge color="neutral" variant="outline" size="xs">{{
                  audienceLabel(widget)
                }}</UBadge>
              </div>
            </div>
          </div>
        </button>
      </div>

      <div v-if="filteredCustomWidgets.length > 0" class="space-y-2">
        <div class="flex items-center justify-between px-1">
          <div class="text-xs font-medium text-muted">
            {{ t('custom') }}
          </div>
          <div class="text-xs font-medium text-muted">
            {{ filteredCustomWidgets.length }}
          </div>
        </div>

        <button
          v-for="widget in filteredCustomWidgets"
          :key="widget.id"
          class="w-full rounded-lg p-3 text-left transition-colors"
          :class="selectedWidgetId === widget.id ? 'bg-primary/10' : 'hover:bg-muted'"
          :aria-pressed="selectedWidgetId === widget.id"
          @click="
            () => {
              void emit('selectWidget', widget)
            }
          "
        >
          <div class="flex items-start gap-3">
            <UIcon :name="widgetIcon(widget)" class="size-5 shrink-0 text-muted" />
            <div class="min-w-0 flex-1 space-y-1">
              <div class="truncate font-semibold text-highlighted">
                {{ presetText(widget.name) }}
              </div>
              <p class="line-clamp-2 text-xs text-muted">
                {{ widgetDescription(widget) }}
              </p>
              <div class="flex flex-wrap gap-1 pt-1">
                <UBadge color="neutral" variant="soft" size="xs">{{ t('custom') }}</UBadge>
              </div>
            </div>
          </div>
        </button>
      </div>

      <div
        v-if="groupedSystemWidgets.length === 0 && filteredCustomWidgets.length === 0"
        class="rounded-xl border border-dashed border-default bg-default p-4 text-sm text-muted"
      >
        {{ t('selector_no_charts') }}
      </div>
    </div>
  </div>
</template>
