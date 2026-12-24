<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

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
    { label: t.value('line_chart'), value: 'line', icon: 'i-lucide-line-chart' },
    { label: t.value('bar_chart'), value: 'bar', icon: 'i-lucide-bar-chart' }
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

  // Live preview config
  const previewConfig = computed(() => {
    return {
      ...state.value,
      timeRange: {
        type: state.value.timeRange.value === 'ytd' ? 'ytd' : 'rolling',
        value: state.value.timeRange.value
      }
    }
  })

  const saving = ref(false)

  watch(
    () => state.value.source,
    (source) => {
      const validFields = new Set(
        ((fieldsData.value as any)?.[source] || []).map((field: any) => field.key)
      )
      state.value.metrics = state.value.metrics.filter((metric) => validFields.has(metric.field))
    }
  )

  async function loadWidget() {
    if (!widgetId.value) return

    loadingWidget.value = true
    try {
      const widget = await $fetch<any, string & {}>(`/api/analytics/widgets/${widgetId.value}`)
      const config = (widget as any).config || {}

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
    } catch (e: any) {
      toast.add({
        title: t.value('builder_toast_load_failed'),
        description: e.data?.statusMessage,
        color: 'error'
      })
      await router.replace('/analytics')
    } finally {
      loadingWidget.value = false
    }
  }

  await loadWidget()

  async function saveChart() {
    if (!state.value.name) {
      toast.add({ title: t.value('builder_toast_name_required'), color: 'error' })
      return
    }
    if (state.value.metrics.length === 0) {
      toast.add({ title: t.value('builder_toast_metric_required'), color: 'error' })
      return
    }

    saving.value = true
    try {
      await $fetch<any, string & {}>('/api/analytics/widgets', {
        method: 'POST',
        body: {
          id: widgetId.value || undefined,
          name: state.value.name,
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
  <UDashboardPanel id="analytics-builder">
    <template #header>
      <UDashboardNavbar>
        <template #leading>
          <div class="flex items-center gap-1">
            <UDashboardSidebarCollapse />
            <UButton
              :aria-label="$t({ key: 'a11y_back', ns: 'common' })"
              color="neutral"
              variant="ghost"
              icon="i-lucide-arrow-left"
              @click="
                () => {
                  void router.back()
                }
              "
            />
          </div>
        </template>
        <template #title>
          <CoachingNavbarLinks />
        </template>
        <template #right>
          <div class="flex items-center gap-2">
            <UButton
              color="neutral"
              variant="outline"
              :label="t('cancel')"
              size="sm"
              @click="
                () => {
                  void router.back()
                }
              "
            />
            <UButton
              color="primary"
              variant="solid"
              :label="widgetId ? t('builder_update') : t('builder_save')"
              icon="i-lucide-save"
              size="sm"
              class="font-bold"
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
          class="w-full shrink-0 md:w-1/3 lg:w-1/4 md:h-full md:overflow-y-auto border-b md:border-b-0 md:border-r border-gray-100 dark:border-gray-800 p-6 space-y-8 bg-neutral-50/30 dark:bg-neutral-900/10"
        >
          <div class="space-y-6">
            <div class="space-y-4">
              <h3 class="text-[10px] font-black uppercase tracking-widest text-neutral-400 italic">
                {{ t('builder_data_scope') }}
              </h3>
              <p class="text-xs text-neutral-500 italic leading-relaxed">
                {{ t('builder_scope_hint') }}
              </p>
              <AnalyticsScopeSelector v-model="state.scope" class="w-full" />
            </div>

            <div class="border-t border-gray-100 dark:border-gray-800" />

            <div>
              <h3
                class="text-[10px] font-black uppercase tracking-widest text-neutral-400 mb-4 italic"
              >
                {{ t('builder_core_definition') }}
              </h3>
              <div class="space-y-4">
                <UFormField :label="t('builder_name')" :help="t('builder_name_help')">
                  <UInput
                    v-model="state.name"
                    :placeholder="t('builder_name_placeholder')"
                    class="w-full"
                  />
                </UFormField>

                <UFormField :label="t('builder_source')" :help="t('builder_source_help')">
                  <USelect v-model="state.source" :items="sourceOptions" class="w-full" />
                </UFormField>

                <UFormField :label="t('chart_type')" :help="t('builder_type_help')">
                  <USelect v-model="state.type" :items="typeOptions" class="w-full" />
                </UFormField>
              </div>
            </div>

            <div class="border-t border-gray-100 dark:border-gray-800" />

            <div>
              <h3
                class="text-[10px] font-black uppercase tracking-widest text-neutral-400 mb-4 italic"
              >
                {{ t('builder_time_aggregation') }}
              </h3>
              <div class="space-y-4">
                <UFormField :label="t('builder_time_range')" :help="t('builder_time_range_help')">
                  <USelect
                    v-model="state.timeRange.value"
                    :items="timeRangeOptions"
                    class="w-full"
                  />
                </UFormField>

                <UFormField :label="t('builder_grouping')" :help="t('builder_grouping_help')">
                  <USelect v-model="state.grouping" :items="groupingOptions" class="w-full" />
                </UFormField>
              </div>
            </div>

            <div class="border-t border-gray-100 dark:border-gray-800" />

            <div>
              <div class="flex items-center justify-between mb-4">
                <h3
                  class="text-[10px] font-black uppercase tracking-widest text-neutral-400 italic"
                >
                  {{ t('builder_metrics') }}
                </h3>
                <UButton
                  color="primary"
                  variant="soft"
                  icon="i-lucide-plus"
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
                class="p-4 border-2 border-dashed border-gray-100 dark:border-gray-800 rounded-xl text-center"
              >
                <span class="text-[10px] font-bold text-neutral-400 uppercase tracking-tight">{{
                  t('builder_no_metrics')
                }}</span>
              </div>

              <div v-else class="space-y-3">
                <div
                  v-for="(metric, index) in state.metrics"
                  :key="index"
                  class="p-3 bg-white dark:bg-neutral-800 border border-gray-100 dark:border-gray-800 rounded-xl space-y-3 relative group"
                >
                  <UButton
                    :aria-label="$t({ key: 'a11y_close', ns: 'common' })"
                    color="error"
                    variant="ghost"
                    icon="i-lucide-x"
                    size="xs"
                    class="absolute -top-2 -right-2 hidden group-hover:flex shadow-sm bg-white dark:bg-gray-900 rounded-full"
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
                      label-attribute="label"
                      value-attribute="key"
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
        <div class="flex-1 md:h-full p-4 sm:p-8 bg-white dark:bg-gray-900 md:overflow-y-auto">
          <div class="max-w-5xl mx-auto h-full flex flex-col">
            <div class="mb-8 flex items-end justify-between">
              <div>
                <h2
                  class="text-3xl font-black text-gray-900 dark:text-white uppercase tracking-tight"
                >
                  {{ state.name || t('builder_untitled') }}
                </h2>
                <div class="flex items-center gap-2 mt-1">
                  <UBadge
                    color="neutral"
                    variant="subtle"
                    size="xs"
                    class="font-black uppercase tracking-widest"
                  >
                    {{ state.source }}
                  </UBadge>
                  <UBadge
                    color="primary"
                    variant="subtle"
                    size="xs"
                    class="font-black uppercase tracking-widest"
                  >
                    {{ state.grouping }}
                  </UBadge>
                </div>
              </div>
              <p
                class="text-[10px] text-neutral-400 italic uppercase font-black tracking-widest mb-1"
              >
                {{ t('builder_live_preview') }}
              </p>
            </div>

            <!-- Preview Chart -->
            <UCard
              class="flex-1 min-h-[400px] border-2 border-primary-500/10 shadow-xl overflow-hidden"
              :ui="{ body: 'p-0 h-full' }"
            >
              <div v-if="loadingWidget" class="h-full flex items-center justify-center">
                <UIcon name="i-heroicons-arrow-path" class="w-8 h-8 animate-spin text-primary" />
              </div>
              <div
                v-else-if="state.metrics.length === 0"
                class="h-full flex flex-col items-center justify-center text-center p-12"
              >
                <div class="inline-flex p-4 bg-neutral-50 dark:bg-neutral-800 rounded-full mb-4">
                  <UIcon name="i-lucide-plus" class="w-8 h-8 text-neutral-300" />
                </div>
                <p class="text-sm font-bold text-neutral-500 uppercase tracking-tight">
                  {{ t('builder_preview_empty') }}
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
