<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import {
    ANALYTICS_PRESET_CATEGORIES,
    ANALYTICS_SYSTEM_PRESETS,
    type AnalyticsOverlayOption,
    type AnalyticsPresetCategory
  } from '~/utils/analytics-presets'
  import WidgetSettingsModal from '~/components/analytics/WidgetSettingsModal.vue'

  const { t } = useTranslate('analytics')
  const { presetText, categoryText, chartTypeText } = usePresetText()
  definePageMeta({
    middleware: 'auth'
  })

  useHead(
    computed(() => ({
      title: t.value('browse_meta_title'),
      meta: [{ name: 'description', content: t.value('browse_meta_description') }]
    }))
  )

  const router = useRouter()
  const route = useRoute()
  const toast = useToast()

  const athletes = ref<any[]>([])
  const loadingAthletes = ref(true)
  const isSettingsModalOpen = ref(false)
  const previewSettings = ref<any>({})

  const { data: customWidgets } = await useFetch('/api/analytics/widgets')
  const { data: dashboards, refresh: refreshDashboards } = await useFetch(
    '/api/analytics/dashboards'
  )

  const leftRailTab = ref<'roster' | 'library'>('roster')
  const athleteSearch = ref('')
  const widgetSearch = ref('')
  const activeCategory = ref<'all' | AnalyticsPresetCategory>('all')
  const rosterMode = ref<'single' | 'compare'>('single')
  const datePickerOpen = ref(false)
  const overlayPickerOpen = ref(false)
  const selectedRangeKey = ref<'preset' | '14d' | '30d' | '90d' | '180d' | 'ytd' | 'custom'>(
    'preset'
  )
  const customStartDate = ref('')
  const customEndDate = ref('')
  const rangeTouched = ref(false)

  const selectedAthleteIds = ref<string[]>([])
  const selectedWidget = ref<any>(ANALYTICS_SYSTEM_PRESETS[0])
  const selectedOverlayIds = ref<string[]>(ANALYTICS_SYSTEM_PRESETS[0]?.defaultOverlays || [])

  const { data: roster, error: rosterError } = await useFetch<any[]>('/api/coaching/athletes', {
    key: 'analytics-browse-roster'
  })
  athletes.value = roster.value || []
  // Without athletes of their own there is nobody to choose, so the charts come first.
  if (athletes.value.length === 0) leftRailTab.value = 'library'
  loadingAthletes.value = false

  onMounted(() => {
    if (!rosterError.value) return
    toast.add({
      title: t.value('browse_toast_roster_title'),
      description:
        rosterError.value.statusCode === 403
          ? t.value('browse_toast_roster_forbidden')
          : t.value('browse_toast_roster_failed'),
      color: 'warning'
    })
  })

  const filteredAthletes = computed(() => {
    const search = athleteSearch.value.trim().toLowerCase()
    return athletes.value.filter(
      (rel) =>
        !search ||
        rel.athlete.name.toLowerCase().includes(search) ||
        rel.athlete.email.toLowerCase().includes(search)
    )
  })

  const customLibraryWidgets = computed(() =>
    ((customWidgets.value as any[]) || []).map((widget) => ({
      ...widget.config,
      id: widget.id,
      name: widget.name,
      description: widget.description || 'Custom visualization',
      isCustom: true,
      category: 'custom' as const,
      audience: 'both',
      visualType: widget.config.visualType || widget.config.type || 'line'
    }))
  )

  const filteredSystemWidgets = computed(() => {
    const search = widgetSearch.value.trim().toLowerCase()

    return ANALYTICS_SYSTEM_PRESETS.filter((widget) => {
      const matchesCategory =
        activeCategory.value === 'all' || widget.category === activeCategory.value
      if (!matchesCategory) return false

      if (!search) return true

      return [
        widget.name,
        widget.description,
        presetText(widget.name),
        presetText(widget.description),
        widget.source,
        widget.category,
        widget.audience
      ].some((value) =>
        String(value || '')
          .toLowerCase()
          .includes(search)
      )
    })
  })

  const groupedSystemWidgets = computed(() =>
    ANALYTICS_PRESET_CATEGORIES.map((category) => ({
      ...category,
      widgets: filteredSystemWidgets.value.filter((widget) => widget.category === category.value)
    })).filter((category) => category.widgets.length > 0)
  )

  const filteredCustomWidgets = computed(() => {
    const search = widgetSearch.value.trim().toLowerCase()
    return customLibraryWidgets.value.filter((widget) => {
      if (!search) return true
      return [widget.name, presetText(widget.name), widget.description, widget.source].some(
        (value) =>
          String(value || '')
            .toLowerCase()
            .includes(search)
      )
    })
  })

  const activeDashboard = computed(() => dashboards.value?.[0] || null)
  const selectedAthletes = computed(() =>
    athletes.value.filter((athlete) => selectedAthleteIds.value.includes(athlete.athleteId))
  )
  const selectedAudienceLabel = computed(() => {
    if (selectedAthletes.value.length === 0) return t.value('browse_personal_data')
    if (selectedAthletes.value.length === 1)
      return selectedAthletes.value[0]?.athlete?.name || t.value('athlete')
    return `${selectedAthletes.value[0]?.athlete?.name || t.value('athletes')} +${selectedAthletes.value.length - 1}`
  })
  const requiresAthleteSelection = computed(
    () =>
      selectedWidget.value?.recommendedScope &&
      selectedWidget.value.recommendedScope !== 'self' &&
      selectedAthleteIds.value.length === 0
  )
  const selectedCategoryLabel = computed(() => {
    const category = ANALYTICS_PRESET_CATEGORIES.find(
      (entry) => entry.value === selectedWidget.value?.category
    )
    return category ? categoryText(category) : t.value('custom')
  })
  const overlayOptions = computed<AnalyticsOverlayOption[]>(
    () => selectedWidget.value?.availableOverlays || []
  )
  const hasOverlayControls = computed(
    () => selectedWidget.value?.isSystem && overlayOptions.value.length > 0
  )
  const overlayLabel = computed(() => {
    if (!hasOverlayControls.value) return t.value('none')
    if (selectedOverlayIds.value.length === 0) return t.value('off')
    if (selectedOverlayIds.value.length === 1) {
      return (
        presetText(
          overlayOptions.value.find((overlay) => overlay.id === selectedOverlayIds.value[0])?.label
        ) || t.value('browse_overlays_active', { count: 1 })
      )
    }
    return t.value('browse_overlays_active', { count: selectedOverlayIds.value.length })
  })
  const compareContextCopy = computed(() => {
    if (selectedAthleteIds.value.length <= 1) return null
    if (selectedWidget.value?.supportsCompareOverlay) {
      return t.value('browse_compare_overlay')
    }

    return t.value('browse_compare_active')
  })
  const presetDefaultTimeRange = computed(
    () => selectedWidget.value?.timeRange || { type: 'rolling', value: '30d' }
  )

  function toDateInputValue(date: Date) {
    return date.toISOString().split('T')[0] || ''
  }

  function resolveEffectiveTimeRange() {
    if (selectedRangeKey.value === 'custom' && customStartDate.value && customEndDate.value) {
      return {
        type: 'fixed',
        startDate: new Date(`${customStartDate.value}T00:00:00.000Z`).toISOString(),
        endDate: new Date(`${customEndDate.value}T23:59:59.999Z`).toISOString()
      }
    }

    if (selectedRangeKey.value === 'ytd') {
      return { type: 'ytd' }
    }

    if (selectedRangeKey.value !== 'preset' && selectedRangeKey.value !== 'custom') {
      return {
        type: 'rolling',
        value: selectedRangeKey.value
      }
    }

    return presetDefaultTimeRange.value
  }

  const effectiveTimeRange = computed(() => resolveEffectiveTimeRange())

  const rangeLabel = computed(() => {
    if (selectedRangeKey.value === 'custom' && customStartDate.value && customEndDate.value) {
      return `${customStartDate.value} - ${customEndDate.value}`
    }

    if (selectedRangeKey.value === 'preset') {
      const presetRange = presetDefaultTimeRange.value
      if (presetRange?.type === 'rolling' && presetRange.value) {
        return `${String(presetRange.value).toUpperCase()}`
      }
      if (presetRange?.type === 'ytd') return 'YTD'
      return t.value('default')
    }

    return selectedRangeKey.value.toUpperCase()
  })

  const previewConfig = computed(() => {
    if (!selectedWidget.value) return null

    return {
      ...selectedWidget.value,
      timeRange: effectiveTimeRange.value,
      overlaySettings: {
        active: [...selectedOverlayIds.value]
      },
      settings: {
        ...previewSettings.value,
        ...(selectedWidget.value.settings || {})
      },
      scope:
        selectedAthleteIds.value.length > 1
          ? { target: 'athletes', targetIds: selectedAthleteIds.value }
          : selectedAthleteIds.value.length === 1
            ? { target: 'athlete', targetId: selectedAthleteIds.value[0] }
            : { target: 'self' }
    }
  })

  watch(
    () => selectedWidget.value?.id,
    () => {
      selectedOverlayIds.value = [...(selectedWidget.value?.defaultOverlays || [])]
      previewSettings.value = { ...(selectedWidget.value?.settings || {}) }
      if (rangeTouched.value) return
      selectedRangeKey.value = 'preset'
      customStartDate.value = ''
      customEndDate.value = ''
    },
    { immediate: true }
  )

  const saving = ref(false)

  // The English fallback is stored with a pinned widget; only the shown text is translated.
  function widgetDescription(widget: any) {
    return widget.isCustom && widget.description === 'Custom visualization'
      ? t.value('custom_visualization')
      : presetText(widget.description)
  }

  async function pinToDashboard() {
    if (requiresAthleteSelection.value) {
      toast.add({
        title: t.value('browse_toast_select_athlete'),
        description: t.value('browse_toast_select_athlete_description'),
        color: 'warning'
      })
      return
    }

    saving.value = true
    try {
      await refreshDashboards()

      let dashboard = activeDashboard.value as any
      if (!dashboard) {
        dashboard = await $fetch<any, string & {}>('/api/analytics/dashboards', {
          method: 'POST',
          body: {
            name: t.value('default_dashboard_name'),
            layout: [],
            scope: previewConfig.value?.scope || { target: 'self' }
          }
        })
        await refreshDashboards()
      }

      if (!dashboard || !previewConfig.value) {
        toast.add({ title: t.value('browse_toast_no_dashboard'), color: 'error' })
        return
      }

      const layout = [...((dashboard.layout as any[]) || [])]
      layout.push({
        ...previewConfig.value,
        instanceId: crypto.randomUUID(),
        scopeMode: 'override',
        timeRangeMode: 'override'
      })

      await $fetch<any, string & {}>('/api/analytics/dashboards', {
        method: 'POST',
        body: {
          id: dashboard.id,
          name: dashboard.name,
          layout,
          scope: dashboard.scope || { target: 'self' }
        }
      })
      await refreshDashboards()

      toast.add({ title: t.value('browse_toast_pinned'), color: 'success' })
    } catch {
      toast.add({ title: t.value('browse_toast_pin_failed'), color: 'error' })
    } finally {
      saving.value = false
    }
  }

  function editWidget() {
    if (selectedWidget.value?.isCustom) {
      router.push(`/analytics/builder?id=${selectedWidget.value.id}`)
      return
    }

    toast.add({ title: t.value('toast_preset_readonly'), color: 'warning' })
  }

  function selectSingleAthlete(athleteId: string | null) {
    rosterMode.value = 'single'
    selectedAthleteIds.value = athleteId ? [athleteId] : []
  }

  function toggleCompareAthlete(athleteId: string) {
    rosterMode.value = 'compare'

    if (selectedAthleteIds.value.includes(athleteId)) {
      selectedAthleteIds.value = selectedAthleteIds.value.filter((id) => id !== athleteId)
      return
    }

    selectedAthleteIds.value = [...selectedAthleteIds.value, athleteId]
  }

  function applyQuickRange(range: '14d' | '30d' | '90d' | '180d' | 'ytd') {
    selectedRangeKey.value = range
    rangeTouched.value = true
  }

  function activateCustomRange() {
    const now = new Date()
    const start = new Date()
    start.setDate(now.getDate() - 29)
    customStartDate.value ||= toDateInputValue(start)
    customEndDate.value ||= toDateInputValue(now)
    selectedRangeKey.value = 'custom'
    rangeTouched.value = true
  }

  function resetToPresetRange() {
    selectedRangeKey.value = 'preset'
    customStartDate.value = ''
    customEndDate.value = ''
    rangeTouched.value = false
  }

  function toggleOverlay(overlayId: string) {
    if (selectedOverlayIds.value.includes(overlayId)) {
      selectedOverlayIds.value = selectedOverlayIds.value.filter((id) => id !== overlayId)
      return
    }

    selectedOverlayIds.value = [...selectedOverlayIds.value, overlayId]
  }

  function resetOverlays() {
    selectedOverlayIds.value = [...(selectedWidget.value?.defaultOverlays || [])]
  }

  function clearOverlays() {
    selectedOverlayIds.value = []
  }

  function closeBrowseOverlays() {
    datePickerOpen.value = false
    overlayPickerOpen.value = false
  }

  const isLibraryOpen = ref(false)

  onBeforeRouteLeave(() => {
    closeBrowseOverlays()
    isLibraryOpen.value = false
  })

  onBeforeUnmount(() => {
    closeBrowseOverlays()
    isLibraryOpen.value = false
  })
</script>

<template>
  <UDashboardPanel id="analytics-browse" :ui="{ body: 'p-0 sm:p-0 lg:p-0' }">
    <template #header>
      <UDashboardNavbar>
        <template #leading>
          <UDashboardSidebarCollapse />
          <UButton
            :aria-label="$t({ key: 'a11y_open_library', ns: 'common' })"
            icon="i-ph-books-bold"
            color="neutral"
            variant="ghost"
            class="lg:hidden"
            @click="
              () => {
                isLibraryOpen = true
              }
            "
          />
        </template>
        <template #title>{{ $t({ key: 'navigation_charts', ns: 'common' }) }}</template>
        <template #right>
          <ClientOnly>
            <div class="flex items-center gap-2">
              <UButton
                to="/analytics"
                color="neutral"
                variant="ghost"
                icon="i-ph-chart-bar-bold"
                :label="$t({ key: 'navigation_analytics', ns: 'common' })"
                size="sm"
                class="hidden font-semibold sm:flex"
              />
              <UButton
                v-if="selectedWidget"
                color="neutral"
                variant="outline"
                icon="i-ph-pencil-simple-bold"
                :label="t('browse_edit_source')"
                size="sm"
                class="hidden font-semibold md:flex"
                @click="
                  () => {
                    void editWidget()
                  }
                "
              />

              <UButton
                v-if="selectedWidget"
                color="primary"
                variant="solid"
                icon="i-ph-push-pin-bold"
                :aria-label="t('pin_to_dashboard')"
                size="sm"
                class="font-semibold"
                :loading="saving"
                @click="
                  () => {
                    void pinToDashboard()
                  }
                "
              >
                <span class="hidden sm:inline">{{ t('pin_to_dashboard') }}</span>
              </UButton>
            </div>
          </ClientOnly>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="flex h-full min-h-0 overflow-hidden">
        <!-- Desktop Sidebar -->
        <aside class="hidden w-80 border-r border-default bg-default lg:block">
          <AnalyticsBrowseSelector
            v-model:left-rail-tab="leftRailTab"
            v-model:athlete-search="athleteSearch"
            v-model:widget-search="widgetSearch"
            v-model:active-category="activeCategory"
            v-model:roster-mode="rosterMode"
            :loading-athletes="loadingAthletes"
            :has-athletes="athletes.length > 0"
            :filtered-athletes="filteredAthletes"
            :selected-athlete-ids="selectedAthleteIds"
            :grouped-system-widgets="groupedSystemWidgets"
            :filtered-custom-widgets="filteredCustomWidgets"
            :selected-widget-id="selectedWidget?.id"
            @select-single-athlete="selectSingleAthlete"
            @toggle-compare-athlete="toggleCompareAthlete"
            @select-widget="selectedWidget = $event"
          />
        </aside>

        <!-- Mobile Sidebar (Drawer) -->
        <USlideover
          v-model:open="isLibraryOpen"
          side="left"
          :title="t('browse_drawer_title')"
          :ui="{ body: 'p-0 sm:p-0' }"
        >
          <template #body>
            <AnalyticsBrowseSelector
              v-model:left-rail-tab="leftRailTab"
              v-model:athlete-search="athleteSearch"
              v-model:widget-search="widgetSearch"
              v-model:active-category="activeCategory"
              v-model:roster-mode="rosterMode"
              :loading-athletes="loadingAthletes"
              :has-athletes="athletes.length > 0"
              :filtered-athletes="filteredAthletes"
              :selected-athlete-ids="selectedAthleteIds"
              :grouped-system-widgets="groupedSystemWidgets"
              :filtered-custom-widgets="filteredCustomWidgets"
              :selected-widget-id="selectedWidget?.id"
              @select-single-athlete="
                (id) => {
                  selectSingleAthlete(id)
                  isLibraryOpen = false
                }
              "
              @toggle-compare-athlete="toggleCompareAthlete"
              @select-widget="
                (w) => {
                  selectedWidget = w
                  isLibraryOpen = false
                }
              "
            />
          </template>
        </USlideover>

        <div class="min-w-0 flex-1 overflow-y-auto bg-canvas px-4 pb-8 pt-3 sm:px-6 lg:px-8">
          <div v-if="selectedWidget" class="mx-auto flex h-full max-w-5xl flex-col">
            <div class="mb-4 border border-default bg-default p-4 sm:mb-6 rounded-xl sm:p-6">
              <div class="space-y-3">
                <div class="flex flex-wrap items-center gap-2">
                  <h2 class="text-lg font-semibold text-highlighted">
                    {{ presetText(selectedWidget.name) }}
                  </h2>
                  <div class="flex flex-wrap gap-1">
                    <UBadge v-if="selectedWidget.flagship" color="warning" variant="soft" size="xs">
                      {{ t('flagship') }}
                    </UBadge>
                    <UBadge color="primary" variant="soft" size="xs">{{
                      selectedCategoryLabel
                    }}</UBadge>
                    <UBadge color="neutral" variant="outline" size="xs">{{
                      chartTypeText(selectedWidget.visualType)
                    }}</UBadge>
                  </div>
                </div>
                <p class="max-w-2xl text-sm text-muted sm:text-base">
                  {{ widgetDescription(selectedWidget) }}
                </p>
                <div
                  v-if="compareContextCopy"
                  class="max-w-3xl rounded-xl bg-muted p-3 text-xs text-muted sm:p-4 sm:text-sm"
                >
                  {{ compareContextCopy }}
                </div>

                <div
                  class="mt-4 flex flex-wrap items-center gap-x-6 gap-y-3 text-xs font-medium text-muted"
                >
                  <div class="flex items-center gap-1.5">
                    <UIcon name="i-ph-user-bold" class="h-3.5 w-3.5" />
                    {{ t('viewing') }}
                    <span class="text-primary">{{ selectedAudienceLabel }}</span>
                  </div>

                  <div class="flex items-center gap-1.5">
                    <UIcon name="i-ph-database-bold" class="h-3.5 w-3.5" />
                    {{ t('source') }}
                    <span class="text-toned">{{ enumLabel(selectedWidget.source) }}</span>
                  </div>

                  <ClientOnly>
                    <div class="flex flex-wrap items-center gap-x-6 gap-y-3">
                      <UPopover v-if="selectedWidget" v-model:open="datePickerOpen">
                        <UButton
                          color="neutral"
                          variant="ghost"
                          icon="i-ph-calendar-dots-bold"
                          size="xs"
                          class="h-auto px-0 py-0 font-semibold text-muted hover:bg-transparent hover:text-toned"
                        >
                          {{ t('date') }}
                          <span class="text-toned">{{ rangeLabel }}</span>
                        </UButton>

                        <template #content>
                          <div class="w-[320px] space-y-4 p-3 sm:w-[350px]">
                            <div class="space-y-1">
                              <div class="text-xs font-medium text-muted">
                                {{ t('date_range') }}
                              </div>
                              <p class="text-xs text-muted">
                                {{ t('browse_date_hint') }}
                              </p>
                            </div>

                            <div class="flex flex-wrap gap-2">
                              <UButton
                                size="xs"
                                :variant="selectedRangeKey === '14d' ? 'soft' : 'outline'"
                                :aria-pressed="selectedRangeKey === '14d'"
                                color="neutral"
                                @click="
                                  () => {
                                    void applyQuickRange('14d')
                                  }
                                "
                                >14D</UButton
                              >
                              <UButton
                                size="xs"
                                :variant="selectedRangeKey === '30d' ? 'soft' : 'outline'"
                                :aria-pressed="selectedRangeKey === '30d'"
                                color="neutral"
                                @click="
                                  () => {
                                    void applyQuickRange('30d')
                                  }
                                "
                                >30D</UButton
                              >
                              <UButton
                                size="xs"
                                :variant="selectedRangeKey === '90d' ? 'soft' : 'outline'"
                                :aria-pressed="selectedRangeKey === '90d'"
                                color="neutral"
                                @click="
                                  () => {
                                    void applyQuickRange('90d')
                                  }
                                "
                                >90D</UButton
                              >
                              <UButton
                                size="xs"
                                :variant="selectedRangeKey === '180d' ? 'soft' : 'outline'"
                                :aria-pressed="selectedRangeKey === '180d'"
                                color="neutral"
                                @click="
                                  () => {
                                    void applyQuickRange('180d')
                                  }
                                "
                                >180D</UButton
                              >
                              <UButton
                                size="xs"
                                :variant="selectedRangeKey === 'ytd' ? 'soft' : 'outline'"
                                :aria-pressed="selectedRangeKey === 'ytd'"
                                color="neutral"
                                @click="
                                  () => {
                                    void applyQuickRange('ytd')
                                  }
                                "
                                >YTD</UButton
                              >
                              <UButton
                                size="xs"
                                :variant="selectedRangeKey === 'custom' ? 'soft' : 'outline'"
                                :aria-pressed="selectedRangeKey === 'custom'"
                                color="neutral"
                                @click="
                                  () => {
                                    void activateCustomRange()
                                  }
                                "
                                >{{ t('custom') }}</UButton
                              >
                            </div>

                            <div
                              v-if="selectedRangeKey === 'custom'"
                              class="grid grid-cols-2 gap-2"
                            >
                              <UFormField :label="t('start')">
                                <UInput v-model="customStartDate" type="date" size="sm" />
                              </UFormField>
                              <UFormField :label="t('end')">
                                <UInput v-model="customEndDate" type="date" size="sm" />
                              </UFormField>
                            </div>

                            <div
                              class="flex items-center justify-between border-t border-default pt-3"
                            >
                              <UButton
                                size="xs"
                                color="neutral"
                                variant="ghost"
                                @click="
                                  () => {
                                    void resetToPresetRange()
                                  }
                                "
                              >
                                {{ t('reset') }}
                              </UButton>
                              <UButton
                                size="xs"
                                color="neutral"
                                variant="outline"
                                @click="
                                  () => {
                                    datePickerOpen = false
                                  }
                                "
                              >
                                {{ t('apply') }}
                              </UButton>
                            </div>
                          </div>
                        </template>
                      </UPopover>

                      <UPopover v-if="hasOverlayControls" v-model:open="overlayPickerOpen">
                        <UButton
                          color="neutral"
                          variant="ghost"
                          icon="i-ph-sliders-horizontal-bold"
                          size="xs"
                          class="h-auto px-0 py-0 font-semibold text-muted hover:bg-transparent hover:text-toned"
                        >
                          {{ t('browse_overlays_label') }}
                          <span class="text-toned">{{ overlayLabel }}</span>
                        </UButton>

                        <template #content>
                          <div class="w-[300px] space-y-4 p-3 sm:w-[320px]">
                            <div class="space-y-1">
                              <div class="text-xs font-medium text-muted">
                                {{ t('browse_overlays') }}
                              </div>
                              <p class="text-xs text-muted">
                                {{ t('browse_overlays_hint') }}
                              </p>
                            </div>

                            <div class="max-h-60 space-y-2 overflow-y-auto">
                              <button
                                v-for="overlay in overlayOptions"
                                :key="overlay.id"
                                class="flex w-full items-start gap-3 rounded-lg p-3 text-left transition-colors"
                                :aria-pressed="selectedOverlayIds.includes(overlay.id)"
                                :class="
                                  selectedOverlayIds.includes(overlay.id)
                                    ? 'bg-primary/10'
                                    : 'hover:bg-muted'
                                "
                                @click="
                                  () => {
                                    void toggleOverlay(overlay.id)
                                  }
                                "
                              >
                                <div
                                  class="mt-0.5 flex h-5 w-5 items-center justify-center rounded-full border border-default"
                                  :class="
                                    selectedOverlayIds.includes(overlay.id)
                                      ? 'bg-primary text-primary-foreground'
                                      : 'bg-default text-transparent'
                                  "
                                >
                                  <UIcon name="i-ph-check-bold" class="h-3.5 w-3.5" />
                                </div>
                                <div class="min-w-0 flex-1">
                                  <div class="text-sm font-semibold text-highlighted">
                                    {{ presetText(overlay.label) }}
                                  </div>
                                  <p class="text-xs text-muted">
                                    {{ presetText(overlay.description) }}
                                  </p>
                                </div>
                              </button>
                            </div>

                            <div
                              class="flex items-center justify-between border-t border-default pt-3"
                            >
                              <UButton
                                size="xs"
                                color="neutral"
                                variant="ghost"
                                @click="
                                  () => {
                                    void clearOverlays()
                                  }
                                "
                              >
                                {{ t('off') }}
                              </UButton>
                              <UButton
                                size="xs"
                                color="neutral"
                                variant="outline"
                                @click="
                                  () => {
                                    overlayPickerOpen = false
                                  }
                                "
                              >
                                {{ t('apply') }}
                              </UButton>
                            </div>
                          </div>
                        </template>
                      </UPopover>

                      <UButton
                        v-if="selectedWidget"
                        color="neutral"
                        variant="ghost"
                        icon="i-ph-sliders-horizontal-bold"
                        size="xs"
                        class="h-auto px-0 py-0 font-semibold text-muted hover:bg-transparent hover:text-toned"
                        @click="
                          () => {
                            isSettingsModalOpen = true
                          }
                        "
                      >
                        {{ t('browse_settings') }}
                        <span class="text-toned">{{ t('browse_config') }}</span>
                      </UButton>
                    </div>
                  </ClientOnly>
                </div>
              </div>
            </div>

            <UCard
              class="min-h-[350px] flex-1 sm:min-h-[450px]"
              :ui="{
                root: 'rounded-xl',
                body: 'p-0 sm:p-4 h-full min-h-[350px] sm:min-h-[450px]'
              }"
            >
              <div
                v-if="requiresAthleteSelection"
                class="flex h-full flex-col items-center justify-center gap-3 p-8 text-center"
              >
                <UIcon name="i-ph-users-bold" class="h-10 w-10 text-muted" />
                <div class="max-w-md space-y-1">
                  <p class="text-sm font-semibold text-highlighted">
                    {{ t('browse_select_preview') }}
                  </p>
                  <p class="text-xs text-muted">
                    {{ t('browse_select_preview_hint') }}
                  </p>
                </div>
              </div>
              <AnalyticsBaseWidget v-else :config="previewConfig" />
            </UCard>

            <div class="mt-4 rounded-xl border border-default bg-default p-4 sm:mt-6">
              <div class="text-xs font-medium text-muted">
                {{ t('why_use') }}
              </div>
              <p class="mt-2 max-w-prose text-sm text-highlighted sm:text-base">
                {{ presetText(selectedWidget.insightCopy) || widgetDescription(selectedWidget) }}
              </p>
            </div>
          </div>

          <div v-else class="flex h-full items-center justify-center p-8 text-center">
            <div class="max-w-xs space-y-4">
              <UIcon
                name="i-ph-chart-bar-bold"
                class="mx-auto h-12 w-12 text-dimmed sm:h-16 sm:w-16"
              />
              <p class="text-sm text-muted sm:text-base">
                {{ t('browse_empty') }}
              </p>
              <UButton
                :label="t('browse_open_explorer')"
                icon="i-ph-books-bold"
                color="neutral"
                variant="outline"
                class="lg:hidden"
                @click="
                  () => {
                    isLibraryOpen = true
                  }
                "
              />
            </div>
          </div>
        </div>
      </div>
    </template>
  </UDashboardPanel>

  <WidgetSettingsModal
    v-if="selectedWidget"
    v-model="isSettingsModalOpen"
    v-model:config="selectedWidget"
  />
</template>
