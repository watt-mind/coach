<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { ANALYTICS_SYSTEM_PRESETS } from '~/utils/analytics-presets'
  import draggable from 'vuedraggable'
  import { announce } from '~/utils/announce'
  import { moveItem } from '~/utils/reorder'
  import { useDebounceFn } from '@vueuse/core'
  import { mobileListCardUi } from '~/utils/mobile-surface-ui'

  const { serverError } = useServerMessage()

  const { t } = useTranslate('analytics')
  const { t: tCommon } = useTranslate('common')
  const { presetText, categoryText } = usePresetText()

  definePageMeta({
    middleware: 'auth'
  })

  useHead(
    computed(() => ({
      title: t.value('hub_meta_title'),
      meta: [{ name: 'description', content: t.value('hub_meta_description') }]
    }))
  )

  const router = useRouter()
  const route = useRoute()
  const activeTab = ref(0)
  const isWidgetLibraryOpen = ref(false)
  const isFieldManagerOpen = ref(false)
  const widgetSearch = ref('')
  const activeCategory = ref<'all' | AnalyticsPresetCategory>('all')
  const isNewDashboardModalOpen = ref(false)
  const isRenameDashboardModalOpen = ref(false)
  const isRenameWidgetModalOpen = ref(false)
  const isExpandedWidgetOpen = ref(false)
  const expandedWidgetInstanceId = ref<string | null>(null)
  const newDashboardName = ref('')
  const renameDashboardId = ref<string | null>(null)
  const renameDashboardName = ref('')
  const renameWidgetInstanceId = ref<string | null>(null)
  const renameWidgetName = ref('')
  const toast = useToast()

  // Data fetching
  const {
    data: dashboards,
    refresh: refreshDashboards,
    pending: loadingDashboards
  } = await useFetch('/api/analytics/dashboards')
  const { data: customWidgets, refresh: refreshWidgets } = await useFetch('/api/analytics/widgets')

  const filteredCustomWidgets = computed(() => {
    const search = widgetSearch.value.trim().toLowerCase()
    const base = ((customWidgets.value as any[]) || []).map((widget) => ({
      ...widget.config,
      id: widget.id,
      name: widget.name,
      description: widget.description || 'Custom visualization',
      isCustom: true,
      category: 'custom' as const,
      audience: 'both',
      visualType: widget.config.visualType || widget.config.type || 'line'
    }))

    return base.filter((widget) => {
      const matchesCategory = activeCategory.value === 'all' || activeCategory.value === 'custom'
      if (!matchesCategory) return false

      if (!search) return true
      return [widget.name, presetText(widget.name), widget.description, widget.source].some(
        (value) =>
          String(value || '')
            .toLowerCase()
            .includes(search)
      )
    })
  })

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

  const toolItems = computed(() => [
    {
      label: t.value('chart_explorer'),
      icon: 'i-ph-monitor-play-bold',
      to: '/analytics/browse'
    },
    {
      label: t.value('workout_explorer'),
      icon: 'i-ph-pulse-bold',
      to: '/analytics/workout-explorer'
    },
    {
      label: t.value('hub_workout_compare'),
      icon: 'i-ph-git-diff-bold',
      to: '/analytics/workout-comparison'
    },
    { label: t.value('chart_builder'), icon: 'i-ph-gavel-bold', to: '/analytics/builder' }
  ])

  const activeDashboardId = ref<string | null>(null)
  const activeDashboard = computed(() => {
    const availableDashboards = dashboards.value || []
    if (activeDashboardId.value) {
      return (
        availableDashboards.find((dashboard: any) => dashboard.id === activeDashboardId.value) ||
        null
      )
    }
    return availableDashboards[0] || null
  })
  const dashboardWidgets = ref<any[]>([])
  const activeScope = ref({ target: 'self' })
  const activeDateRange = ref<any>(null)
  const datePickerOpen = ref(false)
  const selectedRangeKey = ref<'30d' | '90d' | '180d' | 'ytd' | 'custom'>('90d')
  const customStartDate = ref('')
  const customEndDate = ref('')
  const isHydratingDashboardState = ref(false)

  function analyticsLog(message: string, payload?: any) {
    console.log(`[AnalyticsDashboard] ${message}`, payload ?? '')
  }

  function beginHydration(reason: string) {
    analyticsLog('beginHydration', reason)
    isHydratingDashboardState.value = true
  }

  function endHydration() {
    nextTick(() => {
      isHydratingDashboardState.value = false
      analyticsLog('endHydration')
    })
  }

  // Local state for draggable tabs to avoid computed property jitter
  const localTabs = ref<any[]>([])

  const tabs = computed(() => {
    return (dashboards.value || []).map((d: any) => ({
      label: d.name,
      icon: 'i-ph-squares-four-bold',
      slot: 'dashboard',
      id: d.id
    }))
  })

  // Sync localTabs whenever dashboards change (but not while dragging)
  watch(
    tabs,
    (newTabs) => {
      localTabs.value = [...newTabs]
    },
    { immediate: true }
  )

  async function onTabReorder() {
    try {
      // Find the currently active tab ID before reordering
      const currentActiveId = activeDashboardId.value

      await $fetch<any, string & {}>('/api/analytics/dashboards/reorder', {
        method: 'POST',
        body: { ids: localTabs.value.map((t) => t.id) }
      })

      await refreshDashboards()

      // Restore activeTab index based on the new order of the ID
      if (currentActiveId) {
        const newIndex = localTabs.value.findIndex((t) => t.id === currentActiveId)
        if (newIndex !== -1) {
          activeTab.value = newIndex
        }
      }
    } catch (e) {
      toast.add({ title: t.value('hub_toast_tab_order_failed'), color: 'error' })
    }
  }

  // Keep activeTab in sync with activeDashboardId
  watch(activeTab, (newIndex) => {
    const tab = localTabs.value[newIndex]
    if (tab && tab.id) {
      activeDashboardId.value = tab.id
    }
  })

  // Keep activeTab index in sync if activeDashboardId changes externally
  watch(
    activeDashboardId,
    (newId) => {
      if (newId) {
        const index = tabs.value.findIndex((t) => t.id === newId)
        if (index !== -1 && index !== activeTab.value) {
          activeTab.value = index
        }
      }
    },
    { immediate: true }
  )

  watch(
    dashboards,
    (nextDashboards) => {
      if (!activeDashboardId.value && nextDashboards?.length) {
        activeDashboardId.value = nextDashboards[0]?.id || null
      }
    },
    { immediate: true }
  )

  const saving = ref(false)
  const saveQueue = createDashboardSaveQueue({
    save: (draft) =>
      $fetch<any, string & {}>('/api/analytics/dashboards', { method: 'POST', body: draft }),
    refresh: refreshDashboards,
    onError: (error) => {
      console.error('Failed to save dashboard:', error)
      toast.add({
        title: t.value('hub_toast_save_failed'),
        description: serverError(error as any) || t.value('hub_toast_save_failed_description'),
        color: 'error'
      })
    }
  })

  watch(
    () => [activeDashboard.value?.id, (activeDashboard.value as any)?.scope],
    ([dashboardId, savedScope]) => {
      const scope = saveQueue.get(dashboardId)?.scope ?? savedScope
      beginHydration('scope')
      analyticsLog('activeDashboard.scope changed', scope)
      activeScope.value = (scope as any) || { target: 'self' }
      endHydration()
    },
    { immediate: true, deep: true }
  )

  watch(
    () => [activeDashboard.value?.id, (activeDashboard.value as any)?.dateRange],
    ([dashboardId, savedDateRange]) => {
      const draft = saveQueue.get(dashboardId)
      const dateRange = draft ? draft.dateRange : savedDateRange
      beginHydration('dateRange')
      analyticsLog('activeDashboard.dateRange changed', dateRange)
      activeDateRange.value = (dateRange as any) || null

      if (!dateRange) {
        selectedRangeKey.value = '90d'
        customStartDate.value = ''
        customEndDate.value = ''
        endHydration()
        return
      }

      if (dateRange.type === 'fixed') {
        selectedRangeKey.value = 'custom'
        customStartDate.value = String(dateRange.startDate || '').slice(0, 10)
        customEndDate.value = String(dateRange.endDate || '').slice(0, 10)
        endHydration()
        return
      }

      if (dateRange.type === 'ytd') {
        selectedRangeKey.value = 'ytd'
        endHydration()
        return
      }

      selectedRangeKey.value = (dateRange.value as any) || '90d'
      endHydration()
    },
    { immediate: true, deep: true }
  )

  function isRenderableWidget(entry: any) {
    return entry && entry._meta?.type !== 'dashboard-scope'
  }

  watch(
    () => activeDashboard.value?.layout,
    (savedLayout) => {
      const layout = saveQueue.get(activeDashboard.value?.id)?.layout ?? savedLayout
      beginHydration('layout')
      analyticsLog('activeDashboard.layout changed', {
        dashboardId: activeDashboard.value?.id,
        items: Array.isArray(layout) ? layout.length : 0
      })
      if (activeDashboard.value?.id && Array.isArray(layout)) {
        dashboardWidgets.value = layout.filter(isRenderableWidget).map((widget) => ({
          ...widget,
          instanceId: widget.instanceId || crypto.randomUUID()
        }))
      } else if (activeDashboard.value?.id) {
        dashboardWidgets.value = []
      }
      endHydration()
    },
    { immediate: true, deep: true }
  )

  async function saveDashboard() {
    saving.value = true
    try {
      await saveQueue.flush()
    } finally {
      saving.value = false
    }
  }

  function queueSave() {
    const dashboard = activeDashboard.value
    if (!dashboard) return

    saveQueue.add({
      id: dashboard.id,
      name: saveQueue.get(dashboard.id)?.name || dashboard.name,
      layout: dashboardWidgets.value.map((widget) => ({ ...widget })),
      scope: normalizeScope(activeScope.value),
      dateRange: normalizeDateRange(activeDateRange.value)
    })
    debouncedSave()
  }

  const creatingDashboard = ref(false)
  async function createDashboard() {
    if (!newDashboardName.value || creatingDashboard.value) return
    creatingDashboard.value = true
    try {
      const dashboard = await $fetch<any, string & {}>('/api/analytics/dashboards', {
        method: 'POST',
        body: {
          name: newDashboardName.value,
          layout: [],
          scope: { target: 'self' },
          dateRange: { type: 'rolling', value: '90d' }
        }
      })
      await refreshDashboards()
      activeDashboardId.value = (dashboard as any).id
      isNewDashboardModalOpen.value = false
      newDashboardName.value = ''
      toast.add({ title: t.value('hub_toast_created'), color: 'success' })
    } catch (e) {
      toast.add({ title: t.value('hub_toast_create_failed'), color: 'error' })
    } finally {
      creatingDashboard.value = false
    }
  }

  const debouncedSave = useDebounceFn(saveDashboard, 1000)

  // Auto-save layout changes
  watch(
    dashboardWidgets,
    (newVal, oldVal) => {
      // Only save if we have actual changes and it's not the initial load of the dashboard
      if (isHydratingDashboardState.value) {
        analyticsLog('dashboardWidgets watcher ignored during hydration')
        return
      }

      if (activeDashboardId.value && oldVal.length > 0) {
        analyticsLog('dashboardWidgets watcher triggered save', {
          widgetCount: newVal.length,
          previousCount: oldVal.length
        })
        queueSave()
      }
    },
    { deep: true }
  )

  watch(
    activeScope,
    () => {
      if (isHydratingDashboardState.value) {
        analyticsLog('activeScope watcher ignored during hydration')
        return
      }

      if (activeDashboardId.value) {
        analyticsLog('activeScope watcher triggered save', normalizeScope(activeScope.value))
        queueSave()
      }
    },
    { deep: true }
  )

  watch(
    activeDateRange,
    () => {
      if (isHydratingDashboardState.value) {
        analyticsLog('activeDateRange watcher ignored during hydration')
        return
      }

      if (activeDashboardId.value) {
        analyticsLog(
          'activeDateRange watcher triggered save',
          normalizeDateRange(activeDateRange.value)
        )
        queueSave()
      }
    },
    { deep: true }
  )

  function addWidget(widget: any) {
    const newWidget = {
      ...widget,
      instanceId: crypto.randomUUID(),
      scopeMode:
        widget.scope && (widget.scope.target !== 'self' || widget.scope.targetIds?.length)
          ? 'override'
          : 'inherit',
      timeRangeMode: widget.timeRangeMode || 'inherit'
    }
    dashboardWidgets.value.push(newWidget)
    isWidgetLibraryOpen.value = false
    toast.add({ title: t.value('hub_toast_widget_added'), color: 'success' })
  }

  function removeWidget(instanceId: string) {
    dashboardWidgets.value = dashboardWidgets.value.filter((w) => w.instanceId !== instanceId)
    toast.add({ title: t.value('hub_toast_widget_removed'), color: 'neutral' })
  }

  function openRenameWidget(widget: any) {
    renameWidgetInstanceId.value = widget.instanceId
    renameWidgetName.value = widget.name || 'Untitled Widget'
    isRenameWidgetModalOpen.value = true
  }

  function saveWidgetRename() {
    if (!renameWidgetInstanceId.value || !renameWidgetName.value.trim()) return

    dashboardWidgets.value = dashboardWidgets.value.map((widget) =>
      widget.instanceId === renameWidgetInstanceId.value
        ? {
            ...widget,
            name: renameWidgetName.value.trim()
          }
        : widget
    )

    isRenameWidgetModalOpen.value = false
    toast.add({ title: t.value('hub_toast_widget_renamed'), color: 'success' })
  }

  function openRenameDashboard(dashboardId: string) {
    const dashboard = (dashboards.value || []).find((entry: any) => entry.id === dashboardId)
    if (!dashboard) return
    renameDashboardId.value = dashboardId
    renameDashboardName.value = dashboard.name || 'Untitled Dashboard'
    isRenameDashboardModalOpen.value = true
  }

  async function saveDashboardRename() {
    if (!renameDashboardId.value || !renameDashboardName.value.trim()) return

    const dashboard = (dashboards.value || []).find(
      (entry: any) => entry.id === renameDashboardId.value
    )
    if (!dashboard) return

    try {
      await saveQueue.rename(dashboard.id, renameDashboardName.value.trim())
      isRenameDashboardModalOpen.value = false
      toast.add({ title: t.value('hub_toast_renamed'), color: 'success' })
    } catch (error) {
      console.error(error)
      toast.add({ title: t.value('hub_toast_rename_failed'), color: 'error' })
    }
  }

  function editWidget(widget: any) {
    if (widget.comparison?.type === 'workouts') {
      router.push({
        path: '/analytics/workout-comparison',
        query: {
          preset: widget.comparisonPresetId || undefined,
          mode: widget.comparison.mode || 'summary',
          ids: Array.isArray(widget.comparison.workoutIds)
            ? widget.comparison.workoutIds.join(',')
            : undefined
        }
      })
      return
    }

    if (widget.id) {
      router.push(`/analytics/builder?id=${widget.id}`)
    } else {
      toast.add({ title: t.value('toast_preset_readonly'), color: 'warning' })
    }
  }

  function resolveWidgetScope(widget: any) {
    if (widget.scopeMode === 'override' && widget.scope) {
      return widget.scope
    }

    return activeScope.value
  }

  function normalizeScope(scope: any) {
    if (!scope || scope.target === 'self') {
      return { target: 'self' }
    }

    if (scope.target === 'athlete') {
      return {
        target: 'athlete',
        targetId: scope.targetId
      }
    }

    if (scope.target === 'athletes') {
      return {
        target: 'athletes',
        targetIds: Array.isArray(scope.targetIds) ? [...scope.targetIds] : []
      }
    }

    return {
      target: scope.target,
      targetId: scope.targetId
    }
  }

  function normalizeDateRange(range: any) {
    if (!range) return null

    if (range.type === 'fixed') {
      return {
        type: 'fixed',
        startDate: range.startDate,
        endDate: range.endDate
      }
    }

    if (range.type === 'ytd') {
      return { type: 'ytd' }
    }

    return {
      type: 'rolling',
      value: range.value || '90d'
    }
  }

  function isValidTimeRange(range: any) {
    if (!range || typeof range !== 'object') return false
    if (range.type === 'rolling' && range.value) return true
    if (range.type === 'ytd') return true
    if (range.type === 'fixed' && range.startDate && range.endDate) return true
    return false
  }

  function resolveActiveDateRange() {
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

    return {
      type: 'rolling',
      value: selectedRangeKey.value
    }
  }

  const dateRangeLabel = computed(() => {
    if (selectedRangeKey.value === 'custom' && customStartDate.value && customEndDate.value) {
      return `${customStartDate.value} - ${customEndDate.value}`
    }

    return selectedRangeKey.value.toUpperCase()
  })

  const expandedWidget = computed(
    () =>
      dashboardWidgets.value.find(
        (widget) => widget.instanceId === expandedWidgetInstanceId.value
      ) || null
  )

  function pinCurrentScopeToWidget(instanceId: string) {
    dashboardWidgets.value = dashboardWidgets.value.map((widget) =>
      widget.instanceId === instanceId
        ? {
            ...widget,
            scopeMode: 'override',
            scope: normalizeScope(activeScope.value)
          }
        : widget
    )
    toast.add({ title: t.value('hub_toast_own_scope'), color: 'success' })
  }

  function resetWidgetScope(instanceId: string) {
    dashboardWidgets.value = dashboardWidgets.value.map((widget) =>
      widget.instanceId === instanceId
        ? {
            ...widget,
            scopeMode: 'inherit'
          }
        : widget
    )
    toast.add({ title: t.value('hub_toast_tab_scope'), color: 'neutral' })
  }

  function moveMenuItems(
    list: any[],
    index: number,
    label: string,
    direction: 'vertical' | 'horizontal',
    apply: (next: any[]) => void
  ) {
    const item = (step: -1 | 1, key: string, icon: string) => ({
      label: tCommon.value(key),
      icon,
      disabled: !list[index + step],
      onSelect: () => {
        apply(moveItem(list, index, index + step))
        announce(
          tCommon.value('a11y_moved_to_position', {
            item: label,
            position: index + step + 1,
            total: list.length
          })
        )
      }
    })

    return direction === 'vertical'
      ? [
          item(-1, 'a11y_move_up', 'i-ph-arrow-up-bold'),
          item(1, 'a11y_move_down', 'i-ph-arrow-down-bold')
        ]
      : [
          item(-1, 'a11y_move_left', 'i-ph-arrow-left-bold'),
          item(1, 'a11y_move_right', 'i-ph-arrow-right-bold')
        ]
  }

  function widgetMenuItems(widget: any) {
    return [
      ...moveMenuItems(
        dashboardWidgets.value,
        dashboardWidgets.value.findIndex((w) => w.instanceId === widget.instanceId),
        presetText(widget.name),
        'vertical',
        (next) => (dashboardWidgets.value = next)
      ),
      {
        label: t.value('rename'),
        icon: 'i-ph-pencil-simple-line-bold',
        onSelect: () => openRenameWidget(widget)
      },
      {
        label: t.value('edit'),
        icon: 'i-ph-pencil-simple-bold',
        onSelect: () => editWidget(widget)
      },
      widget.scopeMode === 'override'
        ? {
            label: t.value('hub_use_tab_scope'),
            icon: 'i-ph-stack-bold',
            onSelect: () => resetWidgetScope(widget.instanceId)
          }
        : {
            label: t.value('hub_pin_scope'),
            icon: 'i-ph-push-pin-bold',
            onSelect: () => pinCurrentScopeToWidget(widget.instanceId)
          },
      {
        label: t.value('remove'),
        icon: 'i-ph-trash-bold',
        color: 'error' as const,
        onSelect: () => removeWidget(widget.instanceId)
      }
    ]
  }

  function tabMenuItems(dashboardId: string) {
    const index = localTabs.value.findIndex((tab) => tab.id === dashboardId)

    return [
      ...moveMenuItems(
        localTabs.value,
        index,
        localTabs.value[index]?.label,
        'horizontal',
        (next) => {
          localTabs.value = next
          void onTabReorder()
        }
      ),
      {
        label: t.value('hub_rename_tab'),
        icon: 'i-ph-pencil-simple-line-bold',
        onSelect: () => openRenameDashboard(dashboardId)
      }
    ]
  }

  function resolveWidgetTimeRange(widget: any) {
    if (widget.timeRangeMode === 'override' && isValidTimeRange(widget.timeRange)) {
      return widget.timeRange
    }

    if (isValidTimeRange(activeDateRange.value)) {
      return activeDateRange.value
    }

    if (isValidTimeRange(widget.timeRange)) {
      return widget.timeRange
    }

    return { type: 'rolling', value: '90d' }
  }

  function openExpandedWidget(widget: any) {
    expandedWidgetInstanceId.value = widget.instanceId
    isExpandedWidgetOpen.value = true
  }

  function applyQuickRange(range: '30d' | '90d' | '180d' | 'ytd') {
    selectedRangeKey.value = range
    activeDateRange.value = resolveActiveDateRange()
    analyticsLog('applyQuickRange', {
      selectedRangeKey: selectedRangeKey.value,
      activeDateRange: activeDateRange.value
    })
  }

  function activateCustomRange() {
    const now = new Date()
    const start = new Date()
    start.setDate(now.getDate() - 89)
    customStartDate.value ||= start.toISOString().slice(0, 10)
    customEndDate.value ||= now.toISOString().slice(0, 10)
    selectedRangeKey.value = 'custom'
    activeDateRange.value = resolveActiveDateRange()
    analyticsLog('activateCustomRange', {
      customStartDate: customStartDate.value,
      customEndDate: customEndDate.value,
      activeDateRange: activeDateRange.value
    })
  }

  function applyCustomRange() {
    activeDateRange.value = resolveActiveDateRange()
    datePickerOpen.value = false
    analyticsLog('applyCustomRange', {
      customStartDate: customStartDate.value,
      customEndDate: customEndDate.value,
      activeDateRange: activeDateRange.value
    })
  }

  function closeOverlaysForNavigation() {
    analyticsLog('closeOverlaysForNavigation', route.fullPath)
    datePickerOpen.value = false
    isNewDashboardModalOpen.value = false
    isRenameDashboardModalOpen.value = false
    isRenameWidgetModalOpen.value = false
    isFieldManagerOpen.value = false
    isWidgetLibraryOpen.value = false
    isExpandedWidgetOpen.value = false
  }

  onBeforeRouteLeave(() => {
    closeOverlaysForNavigation()
  })

  onBeforeUnmount(() => {
    closeOverlaysForNavigation()
  })
</script>

<template>
  <UDashboardPanel id="analytics-hub">
    <template #header>
      <UDashboardNavbar>
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <div class="flex items-center gap-2">
            <ClientOnly>
              <DashboardTriggerMonitorButton />
            </ClientOnly>
          </div>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="space-y-8">
        <!-- Dashboard Header -->
        <div class="flex flex-col md:flex-row md:items-end justify-between gap-6 px-1 sm:px-0">
          <div>
            <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
              {{ $t({ key: 'navigation_analytics', ns: 'common' }) }}
            </h1>
            <p v-if="activeDashboard?.name" class="mt-1 text-sm text-muted">
              {{ activeDashboard.name }}
            </p>
          </div>

          <div class="flex items-center gap-3 md:justify-end">
            <AnalyticsScopeSelector v-model="activeScope" class="min-w-0 flex-1 md:flex-none" />

            <UPopover v-model:open="datePickerOpen">
              <UButton
                color="neutral"
                variant="outline"
                icon="i-ph-calendar-dots-bold"
                size="sm"
                class="size-11 min-h-11 min-w-11 font-semibold md:size-auto md:min-h-0 md:min-w-0"
                :aria-label="dateRangeLabel"
              >
                <span class="hidden md:inline">{{ dateRangeLabel }}</span>
              </UButton>

              <template #content>
                <div class="w-[320px] space-y-4 p-3">
                  <div class="space-y-1">
                    <div class="text-xs font-medium text-muted">
                      {{ t('hub_tab_date_range') }}
                    </div>
                    <p class="text-xs text-muted">
                      {{ t('hub_tab_date_hint') }}
                    </p>
                  </div>

                  <div class="flex flex-wrap gap-2">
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

                  <div v-if="selectedRangeKey === 'custom'" class="grid grid-cols-2 gap-2">
                    <UFormField :label="t('start')">
                      <UInput v-model="customStartDate" type="date" size="sm" />
                    </UFormField>
                    <UFormField :label="t('end')">
                      <UInput v-model="customEndDate" type="date" size="sm" />
                    </UFormField>
                  </div>

                  <div class="flex justify-end border-t border-default pt-3">
                    <UButton
                      size="xs"
                      color="neutral"
                      variant="outline"
                      @click="
                        () => {
                          void applyCustomRange()
                        }
                      "
                    >
                      {{ t('apply') }}
                    </UButton>
                  </div>
                </div>
              </template>
            </UPopover>

            <div
              v-if="saving"
              class="flex items-center gap-1.5 rounded-full border border-default bg-default px-3 py-2"
            >
              <UIcon name="i-ph-circle-notch-bold" class="h-3.5 w-3.5 animate-spin text-dimmed" />
              <span class="text-xs font-medium text-muted">{{ t('saving') }}</span>
            </div>
          </div>
        </div>

        <div
          class="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-default pb-2 px-1 sm:px-0"
        >
          <div
            v-if="localTabs.length"
            class="flex items-center gap-1 overflow-x-auto no-scrollbar py-1"
          >
            <draggable
              v-model="localTabs"
              item-key="id"
              direction="horizontal"
              class="flex items-center gap-1"
              @change="onTabReorder"
            >
              <template #item="{ element, index }">
                <div class="group flex items-center gap-1">
                  <UButton
                    :color="activeTab === index ? 'primary' : 'neutral'"
                    :variant="activeTab === index ? 'soft' : 'ghost'"
                    :aria-pressed="activeTab === index"
                    size="sm"
                    class="font-semibold shrink-0 transition-all duration-200"
                    :class="activeTab === index ? 'px-4' : 'px-3 text-muted hover:text-default'"
                    @click="
                      () => {
                        activeTab = index
                      }
                    "
                  >
                    <template #leading>
                      <UIcon :name="element.icon" class="w-4 h-4" />
                    </template>
                    {{ element.label }}
                  </UButton>
                  <UDropdownMenu :items="tabMenuItems(element.id)">
                    <UButton
                      :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
                      color="neutral"
                      variant="ghost"
                      icon="i-ph-dots-three-bold"
                      size="xs"
                      class="shrink-0 opacity-0 transition group-hover:opacity-100 focus-visible:opacity-100"
                      @click.stop
                    />
                  </UDropdownMenu>
                </div>
              </template>
            </draggable>

            <UButton
              :aria-label="$t({ key: 'a11y_add', ns: 'common' })"
              color="neutral"
              variant="ghost"
              icon="i-ph-plus-bold"
              size="sm"
              class="font-semibold shrink-0 opacity-50 hover:opacity-100"
              @click="
                () => {
                  isNewDashboardModalOpen = true
                }
              "
            />
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <UButton
              color="neutral"
              variant="outline"
              icon="i-ph-gear-six-bold"
              :label="t('hub_manage_metrics')"
              size="sm"
              class="font-semibold hidden sm:flex"
              @click="
                () => {
                  isFieldManagerOpen = true
                }
              "
            />

            <UButton
              color="neutral"
              variant="outline"
              icon="i-ph-plus-bold"
              :label="t('hub_add_widget')"
              size="sm"
              class="font-semibold"
              @click="
                () => {
                  isWidgetLibraryOpen = true
                }
              "
            />

            <UDropdownMenu :items="toolItems" :content="{ align: 'end' }">
              <UButton
                color="neutral"
                variant="outline"
                size="sm"
                trailing-icon="i-ph-caret-down-bold"
              >
                {{ t('hub_tools') }}
              </UButton>
            </UDropdownMenu>
          </div>
        </div>

        <div v-if="tabs[activeTab]?.slot === 'dashboard'">
          <!-- Dashboard Grid -->
          <div v-if="loadingDashboards" class="grid grid-cols-1 lg:grid-cols-2 gap-3 lg:gap-6">
            <USkeleton v-for="i in 2" :key="i" class="h-[400px] rounded-xl" />
          </div>

          <div v-else-if="dashboardWidgets.length > 0">
            <draggable
              v-model="dashboardWidgets"
              item-key="instanceId"
              class="grid grid-cols-1 lg:grid-cols-2 gap-3 lg:gap-6"
              handle=".drag-handle"
            >
              <template #item="{ element }">
                <UCard
                  :ui="{ ...mobileListCardUi, body: 'p-0 sm:p-0 overflow-hidden' }"
                  class="relative group"
                >
                  <template #header>
                    <div class="flex items-center justify-between">
                      <div class="flex items-center gap-2 drag-handle cursor-move">
                        <UIcon name="i-ph-dots-six-vertical-bold" class="w-4 h-4 text-primary" />
                        <h2 class="text-base font-semibold text-highlighted truncate max-w-[200px]">
                          {{ presetText(element.name) }}
                        </h2>
                        <UBadge
                          v-if="element.scopeMode === 'override'"
                          color="primary"
                          variant="soft"
                          size="xs"
                        >
                          {{ t('hub_scoped') }}
                        </UBadge>
                      </div>
                      <div class="flex items-center gap-1">
                        <UButton
                          :aria-label="$t({ key: 'a11y_expand', ns: 'common' })"
                          color="neutral"
                          variant="ghost"
                          icon="i-ph-arrows-out-bold"
                          size="xs"
                          @click="
                            () => {
                              void openExpandedWidget(element)
                            }
                          "
                        />
                        <UDropdownMenu :items="widgetMenuItems(element)">
                          <UButton
                            :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
                            color="neutral"
                            variant="ghost"
                            icon="i-ph-dots-three-bold"
                            size="xs"
                          />
                        </UDropdownMenu>
                      </div>
                    </div>
                  </template>

                  <div class="h-[300px]">
                    <AnalyticsBaseWidget
                      :config="{
                        ...element,
                        scope: resolveWidgetScope(element),
                        timeRange: resolveWidgetTimeRange(element)
                      }"
                    />
                  </div>
                </UCard>
              </template>
            </draggable>
          </div>

          <!-- Empty State -->
          <UiEmptyState
            v-else
            icon="i-ph-chart-bar-bold"
            :title="t('hub_empty_title')"
            :description="t('hub_empty_description')"
          >
            <UButton
              color="neutral"
              variant="outline"
              :label="t('hub_add_system_chart')"
              icon="i-ph-plus-bold"
              @click="
                () => {
                  isWidgetLibraryOpen = true
                }
              "
            />
            <UButton
              :label="t('hub_create_custom_chart')"
              icon="i-ph-gavel-bold"
              to="/analytics/builder"
            />
          </UiEmptyState>
        </div>

        <UiEmptyState
          v-else-if="!loadingDashboards && !tabs.length"
          icon="i-ph-layout-bold"
          :title="t('hub_no_dashboards')"
          :description="t('hub_no_dashboards_description')"
        >
          <UButton
            icon="i-ph-plus-bold"
            :label="t('hub_create_first')"
            @click="
              () => {
                isNewDashboardModalOpen = true
              }
            "
          />
        </UiEmptyState>
      </div>
    </template>
  </UDashboardPanel>

  <!-- Create Dashboard Modal -->
  <UModal
    v-model:open="isNewDashboardModalOpen"
    :title="t('hub_new_dashboard')"
    :description="t('hub_new_dashboard_description')"
  >
    <template #body>
      <UFormField :label="t('hub_dashboard_name')" :help="t('hub_dashboard_name_help')">
        <UInput
          v-model="newDashboardName"
          :placeholder="t('hub_name_placeholder')"
          class="w-full"
          autofocus
          @keyup.enter="createDashboard"
        />
      </UFormField>
    </template>
    <template #footer>
      <UButton
        :label="t('cancel')"
        color="neutral"
        variant="outline"
        @click="
          () => {
            isNewDashboardModalOpen = false
          }
        "
      />
      <UButton
        :label="t('hub_create_dashboard')"
        color="primary"
        variant="solid"
        :loading="creatingDashboard"
        @click="
          () => {
            void createDashboard()
          }
        "
      />
    </template>
  </UModal>

  <UModal
    v-model:open="isRenameDashboardModalOpen"
    :title="t('hub_rename_tab')"
    :description="t('hub_rename_tab_description')"
  >
    <template #body>
      <UFormField :label="t('hub_tab_name')">
        <UInput
          v-model="renameDashboardName"
          :placeholder="t('hub_tab_name_placeholder')"
          class="w-full"
          autofocus
          @keyup.enter="saveDashboardRename"
        />
      </UFormField>
    </template>
    <template #footer>
      <UButton
        :label="t('cancel')"
        color="neutral"
        variant="outline"
        @click="
          () => {
            isRenameDashboardModalOpen = false
          }
        "
      />
      <UButton
        :label="t('save')"
        color="primary"
        variant="solid"
        @click="
          () => {
            void saveDashboardRename()
          }
        "
      />
    </template>
  </UModal>

  <UModal
    v-model:open="isRenameWidgetModalOpen"
    :title="t('hub_rename_widget')"
    :description="t('hub_rename_widget_description')"
  >
    <template #body>
      <UFormField :label="t('hub_widget_name')">
        <UInput
          v-model="renameWidgetName"
          :placeholder="t('hub_widget_name_placeholder')"
          class="w-full"
          autofocus
          @keyup.enter="saveWidgetRename"
        />
      </UFormField>
    </template>
    <template #footer>
      <UButton
        :label="t('cancel')"
        color="neutral"
        variant="outline"
        @click="
          () => {
            isRenameWidgetModalOpen = false
          }
        "
      />
      <UButton
        :label="t('save')"
        color="primary"
        variant="solid"
        @click="
          () => {
            void saveWidgetRename()
          }
        "
      />
    </template>
  </UModal>

  <!-- Custom Field Manager Modal -->
  <UModal
    v-model:open="isFieldManagerOpen"
    :title="t('hub_metric_definitions')"
    :description="t('hub_metric_definitions_description')"
    :ui="{ content: 'sm:max-w-2xl' }"
  >
    <template #body>
      <AnalyticsFieldManager />
    </template>
    <template #footer>
      <UButton
        :label="t('close')"
        color="neutral"
        variant="outline"
        @click="
          () => {
            isFieldManagerOpen = false
          }
        "
      />
    </template>
  </UModal>

  <!-- Widget Library Modal -->
  <UModal
    v-model:open="isWidgetLibraryOpen"
    :title="t('hub_widget_library')"
    :description="t('hub_widget_library_description')"
    :ui="{ content: 'sm:max-w-xl' }"
  >
    <template #body>
      <div class="space-y-6">
        <!-- Explorer Shortcut -->
        <UButton
          color="neutral"
          variant="outline"
          class="flex items-start justify-start p-4 gap-4 text-left h-auto w-full group"
          to="/analytics/browse"
          @click="
            () => {
              isWidgetLibraryOpen = false
            }
          "
        >
          <UIcon name="i-ph-monitor-play-bold" class="size-5 shrink-0 text-muted" />
          <div class="flex-1 min-w-0">
            <p class="text-sm font-semibold text-highlighted transition-colors truncate">
              {{ t('hub_go_explorer') }}
            </p>
            <p class="text-2xs text-muted font-medium">
              {{ t('hub_go_explorer_hint') }}
            </p>
          </div>
          <UIcon name="i-ph-arrow-right-bold" class="w-4 h-4 text-muted self-center" />
        </UButton>

        <UButton
          color="neutral"
          variant="outline"
          class="flex items-start justify-start p-4 gap-4 text-left h-auto w-full group border-2 border-default"
          to="/analytics/workout-explorer"
          @click="
            () => {
              isWidgetLibraryOpen = false
            }
          "
        >
          <UIcon name="i-ph-pulse-bold" class="size-5 shrink-0 text-muted" />
          <div class="flex-1 min-w-0">
            <p class="text-sm font-semibold text-highlighted transition-colors truncate">
              {{ t('hub_open_workout_explorer') }}
            </p>
            <p class="text-2xs text-muted font-medium">
              {{ t('hub_open_workout_explorer_hint') }}
            </p>
          </div>
          <UIcon name="i-ph-arrow-right-bold" class="w-4 h-4 text-dimmed self-center" />
        </UButton>

        <div class="space-y-3">
          <div class="flex items-center gap-2">
            <UInput
              v-model="widgetSearch"
              icon="i-ph-magnifying-glass-bold"
              :placeholder="t('search_charts_ellipsis')"
              :aria-label="t('search_charts_ellipsis')"
              size="sm"
              class="flex-1"
            />
          </div>

          <div class="flex flex-wrap gap-1.5">
            <UButton
              size="xs"
              :color="activeCategory === 'all' ? 'primary' : 'neutral'"
              :variant="activeCategory === 'all' ? 'soft' : 'outline'"
              :aria-pressed="activeCategory === 'all'"
              class="rounded-full"
              @click="
                () => {
                  activeCategory = 'all'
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
                  activeCategory = category.value
                }
              "
            >
              {{ categoryText(category) }}
            </UButton>
            <UButton
              size="xs"
              :color="activeCategory === 'custom' ? 'primary' : 'neutral'"
              :variant="activeCategory === 'custom' ? 'soft' : 'outline'"
              :aria-pressed="activeCategory === 'custom'"
              class="rounded-full"
              @click="
                () => {
                  activeCategory = 'custom'
                }
              "
            >
              {{ t('hub_my_visuals') }}
            </UButton>
          </div>
        </div>

        <div class="space-y-6 max-h-[50vh] overflow-y-auto pr-1">
          <!-- Custom Widgets Section -->
          <div v-if="filteredCustomWidgets?.length" class="space-y-2">
            <h3 class="text-sm font-semibold text-primary">
              {{ t('hub_my_visualizations') }}
            </h3>
            <div class="grid grid-cols-1 gap-3">
              <UButton
                v-for="widget in filteredCustomWidgets"
                :key="widget.id"
                color="neutral"
                variant="outline"
                class="flex items-start justify-start p-4 gap-4 text-left h-auto w-full group"
                @click="
                  () => {
                    void addWidget({ ...widget.config, name: widget.name, id: widget.id })
                  }
                "
              >
                <div class="p-2 bg-default rounded-lg">
                  <UIcon name="i-ph-gavel-bold" class="w-5 h-5 text-muted" />
                </div>
                <div class="flex-1 min-w-0">
                  <p
                    class="text-sm font-semibold text-highlighted group-hover:text-primary transition-colors truncate"
                  >
                    {{ presetText(widget.name) }}
                  </p>
                  <p class="text-xs text-muted font-medium capitalize">
                    {{ widget.config.source }} • {{ widget.config.grouping }}
                  </p>
                </div>
                <UIcon name="i-ph-plus-bold" class="w-4 h-4 text-dimmed self-center" />
              </UButton>
            </div>
          </div>

          <div v-if="filteredSystemWidgets?.length" class="space-y-2">
            <h3 class="text-sm font-semibold text-highlighted">
              {{ t('hub_system_presets') }}
            </h3>
            <div class="grid grid-cols-1 gap-3">
              <UButton
                v-for="preset in filteredSystemWidgets"
                :key="preset.id"
                color="neutral"
                variant="outline"
                class="flex items-start justify-start p-4 gap-4 text-left h-auto w-full group"
                @click="
                  () => {
                    void addWidget(preset)
                  }
                "
              >
                <div class="p-2 bg-default rounded-lg">
                  <UIcon
                    :name="
                      preset.visualType === 'line'
                        ? 'i-ph-chart-line-up-bold'
                        : 'i-ph-chart-bar-bold'
                    "
                    class="w-5 h-5 text-primary"
                  />
                </div>
                <div class="flex-1 min-w-0">
                  <p
                    class="text-sm font-semibold text-highlighted group-hover:text-primary transition-colors truncate"
                  >
                    {{ presetText(preset.name) }}
                  </p>
                  <p class="text-2xs text-muted font-normal line-clamp-1">
                    {{ presetText(preset.description) }}
                  </p>
                </div>
                <UIcon name="i-ph-plus-bold" class="w-4 h-4 text-dimmed self-center" />
              </UButton>
            </div>
          </div>

          <div
            v-if="!filteredCustomWidgets?.length && !filteredSystemWidgets?.length"
            class="py-12 text-center border-2 border-dashed border-default rounded-xl"
          >
            <p class="text-sm text-muted">{{ t('hub_no_matches') }}</p>
            <UButton
              color="neutral"
              variant="link"
              :label="t('hub_clear_filters')"
              size="xs"
              @click="
                () => {
                  widgetSearch = ''
                  activeCategory = 'all'
                }
              "
            />
          </div>
        </div>
      </div>
    </template>
    <template #footer>
      <UButton
        :label="t('close')"
        color="neutral"
        variant="outline"
        @click="
          () => {
            isWidgetLibraryOpen = false
          }
        "
      />
    </template>
  </UModal>

  <UModal
    v-model:open="isExpandedWidgetOpen"
    :title="presetText(expandedWidget?.name) || t('hub_expanded_chart')"
    :description="
      expandedWidget?.description === 'Custom visualization'
        ? t('custom_visualization')
        : presetText(expandedWidget?.description) || t('hub_expanded_description')
    "
    :ui="{ content: 'sm:max-w-5xl' }"
  >
    <template #body>
      <div v-if="expandedWidget" class="h-[70vh] min-h-[520px]">
        <AnalyticsBaseWidget
          :config="{
            ...expandedWidget,
            scope: resolveWidgetScope(expandedWidget),
            timeRange: resolveWidgetTimeRange(expandedWidget)
          }"
        />
      </div>
    </template>
    <template #footer>
      <UButton
        :label="t('close')"
        color="neutral"
        variant="outline"
        @click="
          () => {
            isExpandedWidgetOpen = false
          }
        "
      />
    </template>
  </UModal>
</template>
