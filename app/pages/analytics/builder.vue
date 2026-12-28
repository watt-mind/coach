<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { buildWidgetConfig } from '~/utils/analytics-builder'

  const { serverError } = useServerMessage()

  definePageMeta({
    middleware: 'auth'
  })

  const { t } = useTranslate('analytics')
  const { fieldText } = useSeriesText()
  const router = useRouter()
  const route = useRoute()
  const toast = useToast()

  useHead(
    computed(() => ({
      title: t.value('builder_meta_title'),
      meta: [{ name: 'description', content: t.value('builder_meta_description') }]
    }))
  )
  const widgetId = computed(() => (typeof route.query.id === 'string' ? route.query.id : null))
  const loadingWidget = ref(false)

  const state = ref({
    name: '',
    source: 'workouts',
    type: 'line',
    timeRange: { type: 'rolling', value: '90d' },
    grouping: 'weekly',
    metrics: [] as any[],
    scope: { target: 'self' }
  })

  const { data: fieldsData, pending: loadingFields } = await useFetch('/api/analytics/fields')

  const sourceOptions = computed(() => [
    { label: t.value('workouts'), value: 'workouts' },
    { label: t.value('wellness'), value: 'wellness' }
  ])

  const typeOptions = computed(() => [
    { label: t.value('line_chart'), value: 'line', icon: 'i-ph-chart-line-up-bold' },
    { label: t.value('bar_chart'), value: 'bar', icon: 'i-ph-chart-bar-bold' }
  ])

  const timeRangeOptions = computed(() => [
    { label: t.value('range_last_7'), value: '7d' },
    { label: t.value('range_last_30'), value: '30d' },
    { label: t.value('range_last_90'), value: '90d' },
    { label: t.value('range_ytd'), value: 'ytd' }
  ])

  const groupingOptions = computed(() => [
    { label: t.value('daily'), value: 'daily' },
    { label: t.value('weekly'), value: 'weekly' },
    { label: t.value('monthly'), value: 'monthly' }
  ])

  const aggregationOptions = computed(() => [
    { label: t.value('agg_sum'), value: 'sum' },
    { label: t.value('agg_avg'), value: 'avg' },
    { label: t.value('agg_max'), value: 'max' },
    { label: t.value('agg_min'), value: 'min' },
    { label: t.value('agg_count'), value: 'count' }
  ])

  const availableFields = computed(() => {
    if (!fieldsData.value) return []
    const fields = (fieldsData.value as any)[state.value.source] || []
    return fields.map((field: any) => ({ ...field, label: fieldText(field) }))
  })

  /** A chart with an unknown field cannot be drawn, here or on a dashboard. */
  const hasValidMetrics = computed(() => {
    const keys = new Set(availableFields.value.map((field: any) => field.key))
    return state.value.metrics.every((metric) => keys.has(metric.field) && metric.aggregation)
  })

  function addMetric() {
    if (availableFields.value.length === 0) {
      toast.add({ title: t.value('builder_toast_no_fields'), color: 'warning' })
      return
    }

    state.value.metrics.push({
      field: availableFields.value[0]?.key || '',
      aggregation: 'avg'
    })
  }

  function removeMetric(index: number) {
    state.value.metrics.splice(index, 1)
  }

  /** The config of the chart being edited, as it was saved. */
  const savedConfig = shallowRef<Record<string, any> | null>(null)

  // Live preview config
  const previewConfig = computed(() => buildWidgetConfig(savedConfig.value, state.value))

  const saving = ref(false)

  const { data: coachedAthletes } = await useFetch<any[]>('/api/coaching/athletes', {
    key: 'analytics-browse-roster'
  })

  const sourceLabel = computed(
    () => sourceOptions.value.find((option) => option.value === state.value.source)?.label
  )
  const groupingLabel = computed(
    () => groupingOptions.value.find((option) => option.value === state.value.grouping)?.label
  )

  watch(
    () => state.value.source,
    (source) => {
      const validFields = new Set(
        ((fieldsData.value as any)?.[source] || []).map((field: any) => field.key)
      )
      state.value.metrics = state.value.metrics.filter((metric) => validFields.has(metric.field))
    }
  )

  const requestFetch = useRequestFetch()
  const {
    data: loadedWidget,
    error: loadedWidgetError,
    pending: widgetPending
  } = await useAsyncData(
    () => `analytics-builder-widget-${widgetId.value || 'new'}`,
    async () => {
      if (!widgetId.value) return null
      return await (requestFetch as any)(`/api/analytics/widgets/${widgetId.value}`)
    },
    { watch: [widgetId] }
  )

  watch(
    widgetPending,
    (pending) => {
      loadingWidget.value = pending
    },
    { immediate: true }
  )

  watch(
    loadedWidget,
    (widget) => {
      if (!widget) return
      const config = (widget as any).config || {}
      savedConfig.value = config
      state.value = {
        name: (widget as any).name || '',
        source: config.source || 'workouts',
        type: config.type || 'line',
        timeRange:
          config.timeRange?.type === 'ytd'
            ? { type: 'ytd', value: 'ytd' }
            : config.timeRange || { type: 'rolling', value: '90d' },
        grouping: config.grouping || 'weekly',
        metrics: Array.isArray(config.metrics) ? [...config.metrics] : [],
        scope: config.scope || { target: 'self' }
      }
    },
    { immediate: true }
  )

  if (loadedWidgetError.value && widgetId.value) {
    if (import.meta.client) {
      toast.add({
        title: t.value('builder_toast_load_failed'),
        description: serverError(loadedWidgetError.value),
        color: 'error'
      })
    }
    await navigateTo('/analytics', { replace: true })
  }

  async function saveChart() {
    if (!state.value.name.trim()) {
      toast.add({ title: t.value('builder_toast_name_required'), color: 'error' })
      return
    }
    if (state.value.metrics.length === 0) {
      toast.add({ title: t.value('builder_toast_metric_required'), color: 'error' })
      return
    }
    if (!hasValidMetrics.value) {
      toast.add({ title: t.value('builder_toast_field_required'), color: 'error' })
      return
    }

    saving.value = true
    try {
      await $fetch<any, string & {}>('/api/analytics/widgets', {
        method: 'POST',
        body: {
          id: widgetId.value || undefined,
          name: state.value.name.trim(),
          config: previewConfig.value
        }
      })
      toast.add({
        title: widgetId.value ? t.value('builder_toast_updated') : t.value('builder_toast_saved'),
        color: 'success'
      })
      router.push('/analytics')
    } catch (e) {
      toast.add({ title: t.value('builder_toast_save_failed'), color: 'error' })
    } finally {
      saving.value = false
    }
  }
</script>

<template>
  <UDashboardPanel id="analytics-builder" :ui="{ body: 'p-0 sm:p-0 lg:p-0' }">
    <template #header>
      <UDashboardNavbar>
        <template #leading>
          <UiBackButton to="/analytics/browse" history icon-only />
        </template>
        <template #title>{{ t('chart_builder') }}</template>
        <template #right>
          <div class="flex items-center gap-2">
            <UButton
              color="neutral"
              variant="outline"
              :label="t('cancel')"
              size="sm"
              class="hidden sm:inline-flex"
              @click="
                () => {
                  void goBackOr('/analytics/browse')
                }
              "
            />
            <UButton
              color="primary"
              variant="solid"
              :label="widgetId ? t('builder_update') : t('builder_save')"
              icon="i-ph-floppy-disk-bold"
              size="sm"
              :loading="saving"
              @click="
                () => {
                  void saveChart()
                }
              "
            />
          </div>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="flex h-full flex-col overflow-y-auto md:flex-row md:overflow-hidden">
        <!-- Left Pane: Controls -->
        <div
          class="w-full shrink-0 md:w-1/3 lg:w-1/4 md:h-full md:overflow-y-auto border-b md:border-b-0 md:border-r border-default p-6 space-y-8 bg-muted"
        >
          <div class="space-y-6">
            <div v-if="coachedAthletes?.length" class="space-y-4">
              <h2 class="text-base font-semibold text-highlighted">
                {{ t('builder_data_scope') }}
              </h2>
              <p class="text-xs text-muted leading-relaxed">
                {{ t('builder_scope_hint') }}
              </p>
              <AnalyticsScopeSelector v-model="state.scope" class="w-full" />
            </div>

            <div v-if="coachedAthletes?.length" class="border-t border-default" />

            <div>
              <h2 class="text-base font-semibold text-highlighted mb-4">
                {{ t('builder_core_definition') }}
              </h2>
              <div class="space-y-4">
                <UFormField :label="t('builder_name')">
                  <UInput
                    v-model="state.name"
                    :placeholder="t('builder_name_placeholder')"
                    class="w-full"
                  />
                </UFormField>

                <UFormField :label="t('builder_source')">
                  <USelect v-model="state.source" :items="sourceOptions" class="w-full" />
                </UFormField>

                <UFormField :label="t('chart_type')">
                  <USelect v-model="state.type" :items="typeOptions" class="w-full" />
                </UFormField>
              </div>
            </div>

            <div class="border-t border-default" />

            <div>
              <h2 class="text-base font-semibold text-highlighted mb-4">
                {{ t('builder_time_aggregation') }}
              </h2>
              <div class="space-y-4">
                <UFormField :label="t('builder_time_range')">
                  <USelect
                    v-model="state.timeRange.value"
                    :items="timeRangeOptions"
                    class="w-full"
                  />
                </UFormField>

                <UFormField :label="t('builder_grouping')">
                  <USelect v-model="state.grouping" :items="groupingOptions" class="w-full" />
                </UFormField>
              </div>
            </div>

            <div class="border-t border-default" />

            <div>
              <div class="mb-4 flex flex-wrap items-center justify-between gap-2">
                <h2 class="text-base font-semibold text-highlighted">
                  {{ t('builder_metrics') }}
                </h2>
                <UButton
                  color="neutral"
                  variant="outline"
                  icon="i-ph-plus-bold"
                  size="xs"
                  :label="t('builder_add_metric')"
                  @click="
                    () => {
                      void addMetric()
                    }
                  "
                />
              </div>

              <div
                v-if="state.metrics.length === 0"
                class="p-4 border-2 border-dashed border-default rounded-xl text-center"
              >
                <span class="text-xs font-medium text-muted">{{ t('builder_no_metrics') }}</span>
              </div>

              <div v-else class="space-y-3">
                <div
                  v-for="(metric, index) in state.metrics"
                  :key="index"
                  class="relative space-y-3 rounded-xl border border-default bg-default p-3"
                >
                  <UButton
                    :aria-label="$t({ key: 'a11y_close', ns: 'common' })"
                    color="error"
                    variant="ghost"
                    icon="i-ph-x-bold"
                    size="xs"
                    class="absolute -top-2 -right-2 rounded-full bg-default"
                    @click="
                      () => {
                        void removeMetric(index)
                      }
                    "
                  />

                  <UFormField :label="t('builder_field')" size="xs">
                    <USelect
                      v-model="metric.field"
                      :items="availableFields"
                      class="w-full"
                      value-key="key"
                    />
                  </UFormField>

                  <UFormField :label="t('builder_aggregation')" size="xs">
                    <USelect
                      v-model="metric.aggregation"
                      :items="aggregationOptions"
                      class="w-full"
                    />
                  </UFormField>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Right Pane: Live Preview -->
        <div class="flex-1 md:h-full p-4 sm:p-8 bg-default md:overflow-y-auto">
          <div class="max-w-5xl mx-auto h-full flex flex-col">
            <div class="mb-8 flex items-end justify-between">
              <div>
                <h2 class="text-lg font-semibold text-highlighted">
                  {{ state.name || t('builder_untitled') }}
                </h2>
                <div class="flex items-center gap-2 mt-1">
                  <UBadge color="neutral" variant="subtle" size="xs" class="font-semibold">
                    {{ sourceLabel }}
                  </UBadge>
                  <UBadge color="primary" variant="subtle" size="xs" class="font-semibold">
                    {{ groupingLabel }}
                  </UBadge>
                </div>
              </div>
              <p class="text-xs text-muted font-medium mb-1">
                {{ t('builder_live_preview') }}
              </p>
            </div>

            <!-- Preview Chart -->
            <UCard class="flex-1 min-h-[400px] overflow-hidden" :ui="{ body: 'p-0 h-full' }">
              <div v-if="loadingWidget" class="h-full flex items-center justify-center">
                <UIcon name="i-ph-circle-notch-bold" class="w-8 h-8 animate-spin text-primary" />
              </div>
              <div
                v-else-if="state.metrics.length === 0"
                class="h-full flex flex-col items-center justify-center text-center p-12"
              >
                <div class="inline-flex p-4 bg-muted rounded-full mb-4">
                  <UIcon name="i-ph-plus-bold" class="w-8 h-8 text-dimmed" />
                </div>
                <p class="text-sm font-semibold text-muted">
                  {{ t('builder_preview_empty') }}
                </p>
              </div>
              <div
                v-else-if="!hasValidMetrics"
                class="h-full flex items-center justify-center text-center p-12"
              >
                <p class="text-sm font-semibold text-muted">
                  {{ t('builder_toast_field_required') }}
                </p>
              </div>
              <AnalyticsBaseWidget v-else :config="previewConfig" />
            </UCard>
          </div>
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>
