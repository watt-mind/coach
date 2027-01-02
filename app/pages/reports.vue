<template>
  <!-- Configure Custom Report Modal (Legacy/Advanced) -->
  <UiSaveModal
    v-model:open="showConfigModal"
    :saving="startingCustomReport"
    :title="t('config_title', 'Configure Custom Report')"
    :description="
      t(
        'config_description',
        'Create a customized analysis report with your specified filters and timeframe'
      )
    "
    :ui="{ content: 'sm:max-w-2xl', body: 'p-0 sm:p-0' }"
    @after:leave="reportTrigger?.focus()"
  >
    <template #body>
      <ReportConfigModal
        :submitting="startingCustomReport"
        @generate="handleCustomReport"
        @close="showConfigModal = false"
      />
    </template>
  </UiSaveModal>

  <!-- Select Report Template Modal (New) -->
  <UModal
    v-model:open="showSelectModal"
    :title="t('select_title', 'Create New Report')"
    :description="t('select_description', 'Select a report template to analyze your training data')"
    :ui="{ content: 'sm:max-w-3xl' }"
  >
    <template #body>
      <div>
        <div v-if="loadingTemplates" class="flex justify-center p-8">
          <UIcon name="i-ph-circle-notch-bold" class="w-8 h-8 animate-spin text-primary" />
        </div>
        <div v-else class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <!-- Templates -->
          <UButton
            v-for="template in templates"
            :key="template.id"
            variant="outline"
            color="neutral"
            class="flex flex-col items-start p-4 h-auto text-left transition-all hover:ring-2 hover:ring-primary/50"
            @click="
              () => {
                void generateReport(template.type || 'TEMPLATE', template.id)
              }
            "
          >
            <div class="flex items-center gap-3 mb-2 w-full">
              <UIcon
                :name="template.icon || 'i-ph-file-text-bold'"
                class="w-6 h-6 text-primary shrink-0"
              />
              <span class="font-semibold text-base flex-1">{{ template.name }}</span>
            </div>
            <p class="text-sm text-muted line-clamp-2">{{ template.description }}</p>
          </UButton>

          <!-- Custom Report Button -->
          <UButton
            variant="outline"
            color="neutral"
            class="flex flex-col items-start p-4 h-auto text-left border-dashed"
            @click="
              () => {
                void openCustomReportConfig()
              }
            "
          >
            <div class="flex items-center gap-3 mb-2">
              <UIcon name="i-ph-sliders-horizontal-bold" class="w-6 h-6 shrink-0" />
              <span class="font-semibold text-base">{{ t('type_custom', 'Custom Report') }}</span>
            </div>
            <p class="text-sm text-muted">
              {{
                t(
                  'select_custom_description',
                  'Configure a one-off report with custom filters and timeframe.'
                )
              }}
            </p>
          </UButton>
        </div>
      </div>
    </template>
    <template #footer>
      <UButton color="neutral" variant="outline" @click="showSelectModal = false">
        {{ t('select_cancel', 'Cancel') }}
      </UButton>
    </template>
  </UModal>

  <UDashboardPanel id="reports">
    <template #header>
      <UDashboardNavbar :ui="{ title: 'hidden!' }" :title="t('list_title', 'Reports')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <div class="flex gap-2 sm:gap-3 items-center">
            <UButton
              :loading="reportStore.generating"
              icon="i-ph-plus-bold"
              color="primary"
              variant="solid"
              size="sm"
              @click="openReportSelector"
            >
              <span class="hidden sm:inline">{{ t('list_new_report', 'New Report') }}</span>
              <span class="sm:hidden">{{ t('list_new_report_short', 'New') }}</span>
            </UButton>
          </div>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="space-y-6">
        <!-- Dashboard Branding -->
        <div>
          <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
            {{ t('list_title', 'Reports') }}
          </h1>
          <UiGarminCredit />
        </div>

        <!-- Reports Table -->
        <div class="bg-default rounded-xl overflow-hidden border border-default">
          <div v-if="isLoading" class="hidden md:block overflow-x-auto">
            <table class="min-w-full divide-y divide-default">
              <thead class="bg-muted">
                <tr>
                  <th class="px-3 py-3 lg:px-6 text-left text-xs font-medium text-muted">
                    {{ t('list_column_type', 'Report Type') }}
                  </th>
                  <th class="px-3 py-3 lg:px-6 text-left text-xs font-medium text-muted">
                    {{ t('list_column_date_range', 'Date Range') }}
                  </th>
                  <th class="px-3 py-3 lg:px-6 text-left text-xs font-medium text-muted">
                    {{ t('list_column_status', 'Status') }}
                  </th>
                  <th class="px-3 py-3 lg:px-6 text-left text-xs font-medium text-muted">
                    {{ t('list_column_created', 'Created') }}
                  </th>
                  <th class="px-3 py-3 lg:px-6 text-left text-xs font-medium text-muted">
                    {{ t('list_column_actions', 'Actions') }}
                  </th>
                </tr>
              </thead>
              <tbody class="bg-default divide-y divide-default">
                <tr v-for="i in 5" :key="i">
                  <td v-for="j in 5" :key="j" class="px-6 py-4">
                    <USkeleton class="h-4 w-full" />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div v-if="isLoading" class="divide-y divide-default md:hidden">
            <UCard
              v-for="i in 3"
              :key="`report-mobile-skeleton-${i}`"
              :ui="{
                root: 'rounded-none shadow-none ring-0 border-0',
                body: 'p-4 space-y-3'
              }"
            >
              <USkeleton class="h-5 w-2/3" />
              <USkeleton class="h-4 w-1/2" />
              <USkeleton class="h-10 w-full" />
            </UCard>
          </div>

          <div v-else-if="reportStore.status === 'error'" class="p-8 text-center text-error">
            <UIcon name="i-ph-warning-circle-bold" class="w-8 h-8 mx-auto mb-2" />
            <p>{{ t('list_error_title', 'Error loading reports') }}</p>
            <UButton
              size="sm"
              color="neutral"
              variant="outline"
              class="mt-2"
              @click="() => reportStore.fetchReports()"
              >{{ t('list_error_retry', 'Retry') }}</UButton
            >
          </div>

          <UiEmptyState
            v-else-if="!reportStore.reports.length"
            icon="i-ph-file-text-bold"
            :title="t('list_empty_title', 'No reports yet')"
            flat
          >
            <UButton
              :loading="reportStore.generating"
              icon="i-ph-plus-bold"
              @click="openReportSelector"
            >
              {{ t('list_empty_cta', 'Create First Report') }}
            </UButton>
          </UiEmptyState>

          <div v-else>
            <div class="hidden md:block overflow-x-auto">
              <table class="min-w-full divide-y divide-default">
                <thead class="bg-muted">
                  <tr>
                    <th class="px-3 py-3 lg:px-6 text-left text-xs font-medium text-muted">
                      {{ t('list_column_type', 'Report Type') }}
                    </th>
                    <th class="px-3 py-3 lg:px-6 text-left text-xs font-medium text-muted">
                      {{ t('list_column_date_range', 'Date Range') }}
                    </th>
                    <th class="px-3 py-3 lg:px-6 text-left text-xs font-medium text-muted">
                      {{ t('list_column_status', 'Status') }}
                    </th>
                    <th class="px-3 py-3 lg:px-6 text-left text-xs font-medium text-muted">
                      {{ t('list_column_created', 'Created') }}
                    </th>
                    <th class="px-3 py-3 lg:px-6 text-left text-xs font-medium text-muted">
                      {{ t('list_column_actions', 'Actions') }}
                    </th>
                  </tr>
                </thead>
                <tbody class="bg-default divide-y divide-default">
                  <tr
                    v-for="report in reportStore.reports"
                    :key="report.id"
                    class="hover:bg-muted transition-colors"
                  >
                    <td class="px-3 py-4 lg:px-6 text-sm text-highlighted">
                      <div class="flex items-center gap-2">
                        <UIcon :name="getReportIcon(report)" class="size-5 shrink-0 text-primary" />
                        <span class="font-medium">{{ getReportTitle(report) }}</span>
                      </div>
                    </td>
                    <td class="px-3 py-4 lg:px-6 whitespace-nowrap text-sm text-toned">
                      {{ formatDateRange(report) }}
                    </td>
                    <td class="px-3 py-4 lg:px-6 whitespace-nowrap text-sm">
                      <span :class="getStatusBadgeClass(report.status)">
                        {{ getStatusLabel(report.status) }}
                      </span>
                    </td>
                    <td class="px-3 py-4 lg:px-6 whitespace-nowrap text-sm text-toned">
                      {{ formatDateTime(report.createdAt) }}
                    </td>
                    <td class="px-3 py-4 lg:px-6 whitespace-nowrap text-sm">
                      <div class="flex items-center gap-2">
                        <UButton
                          size="xs"
                          color="neutral"
                          variant="outline"
                          @click="
                            () => {
                              void navigateTo(`/report/${report.id}`)
                            }
                          "
                        >
                          {{ t('list_view_report', 'View Report') }}
                        </UButton>
                        <AiFeedback
                          v-if="report.llmUsageId"
                          :llm-usage-id="report.llmUsageId"
                          :initial-feedback="report.feedback"
                          :initial-feedback-text="report.feedbackText"
                        />
                      </div>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div class="divide-y divide-default md:hidden">
              <UCard
                v-for="report in reportStore.reports"
                :key="`report-mobile-${report.id}`"
                class="relative"
                :ui="{
                  root: 'rounded-none shadow-none ring-0 border-0',
                  body: 'p-4 space-y-3'
                }"
              >
                <div class="flex items-start gap-3">
                  <UIcon
                    :name="getReportIcon(report)"
                    class="mt-0.5 w-5 h-5 shrink-0 text-primary"
                  />
                  <div class="min-w-0 flex-1">
                    <h2 class="text-base font-semibold text-highlighted">
                      <NuxtLink :to="`/report/${report.id}`" class="hover:text-primary">
                        <span class="absolute inset-0" aria-hidden="true" />
                        {{ getReportTitle(report) }}
                      </NuxtLink>
                    </h2>
                    <p class="mt-0.5 text-sm text-muted">
                      {{ formatDateRange(report) }}
                    </p>
                    <span
                      v-if="report.status !== 'COMPLETED'"
                      class="mt-2"
                      :class="getStatusBadgeClass(report.status)"
                      >{{ getStatusLabel(report.status) }}</span
                    >
                  </div>
                  <UIcon name="i-ph-caret-right-bold" class="mt-1 size-4 shrink-0 text-dimmed" />
                </div>
                <div v-if="report.llmUsageId" class="relative pl-8">
                  <AiFeedback
                    :llm-usage-id="report.llmUsageId"
                    :initial-feedback="report.feedback"
                    :initial-feedback-text="report.feedbackText"
                  />
                </div>
              </UCard>
            </div>
            <div v-if="reportStore.hasMore" class="flex justify-center p-4">
              <UButton
                color="neutral"
                variant="outline"
                :loading="reportStore.loadingMore"
                @click="reportStore.fetchReports(true)"
                >{{ t('list_load_more') }}</UButton
              >
            </div>
          </div>
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
  import { useEnumLabel } from '~/composables/useEnumLabel'
  import { useTranslate } from '@tolgee/vue'
  import { createRepeatable } from '~/utils/repeatable-create'

  const { enumLabel } = useEnumLabel()

  const { t } = useTranslate('report')

  // State
  const showConfigModal = ref(false)
  const showSelectModal = ref(false)
  let reportTrigger: HTMLElement | null = null

  function openReportSelector(event: MouseEvent) {
    reportTrigger = event.currentTarget as HTMLElement
    showSelectModal.value = true
  }

  const templates = ref<any[]>([])
  const loadingTemplates = ref(false)
  const toast = useToast()
  const { formatDate: baseFormatDate, formatDateUTC, formatDateTime } = useFormat()

  const reportStore = useReportStore()

  definePageMeta({
    middleware: 'auth'
  })

  useHead(
    computed(() => ({
      title: t.value('list_title', 'Reports'),
      meta: [
        {
          name: 'description',
          content: t.value(
            'list_meta_description',
            'Generate and view AI-powered coaching reports, including weekly analysis, workout insights, and nutrition reviews.'
          )
        },
        { property: 'og:title', content: t.value('list_og_title', 'Reports | Coach Watts') },
        {
          property: 'og:description',
          content: t.value(
            'list_meta_description',
            'Generate and view AI-powered coaching reports, including weekly analysis, workout insights, and nutrition reviews.'
          )
        }
      ]
    }))
  )

  // What is already listed stays while it is loaded again
  const isLoading = computed(
    () => ['idle', 'pending'].includes(reportStore.status) && !reportStore.reports.length
  )
  onMounted(() => void fetchTemplates())
  await usePageLoad('reports', () => reportStore.fetchReports())

  const fetchTemplates = async () => {
    loadingTemplates.value = true
    try {
      templates.value = await ($fetch as any)('/api/reports/templates')
    } catch (error) {
      console.error('Error fetching templates:', error)
    } finally {
      loadingTemplates.value = false
    }
  }

  // Centralized report type configuration (Legacy fallback + overrides).
  // Labels reuse the `type_*` keys already used by the report detail page so both
  // surfaces name a report type identically. `label` is the English default handed
  // to Tolgee for locales that have not translated the key yet.
  const REPORT_TYPE_CONFIG: Record<string, { labelKey: string; label: string; icon: string }> = {
    LAST_3_WORKOUTS: {
      labelKey: 'type_last_3_workouts',
      label: 'Last 3 Workouts Analysis',
      icon: 'i-ph-chart-bar-bold'
    },
    WEEKLY_ANALYSIS: {
      labelKey: 'type_weekly_analysis',
      label: 'Weekly Training Analysis',
      icon: 'i-ph-calendar-blank-bold'
    },
    LAST_3_NUTRITION: {
      labelKey: 'type_last_3_nutrition',
      label: 'Last 3 Days Nutrition Analysis',
      icon: 'i-ph-fork-knife-bold'
    },
    LAST_7_NUTRITION: {
      labelKey: 'type_last_7_nutrition',
      label: 'Weekly Nutrition Analysis',
      icon: 'i-ph-fork-knife-bold'
    },
    RACE_PREP: {
      labelKey: 'type_race_prep',
      label: 'Race Preparation Report',
      icon: 'i-ph-trophy-bold'
    },
    DAILY_SUGGESTION: {
      labelKey: 'type_daily_suggestion',
      label: 'Daily Coaching Brief',
      icon: 'i-ph-lightbulb-bold'
    },
    ATHLETE_PROFILE: {
      labelKey: 'type_athlete_profile',
      label: 'Athlete profile',
      icon: 'i-ph-user-circle-bold'
    },
    CUSTOM: {
      labelKey: 'type_custom',
      label: 'Custom Report',
      icon: 'i-ph-sliders-horizontal-bold'
    }
  }

  const sendReport = createRepeatable()

  const generateReport = async (reportType: string, templateId?: string) => {
    showSelectModal.value = false
    try {
      const reportId = await sendReport(`${reportType}:${templateId ?? ''}`, (requestId) =>
        reportStore.generateReport(reportType, templateId ? { templateId } : undefined, requestId)
      )
      navigateTo(`/report/${reportId}`)
    } catch (error) {
      // Error handling is done in store
    }
  }

  const openCustomReportConfig = () => {
    showConfigModal.value = true
    showSelectModal.value = false
  }

  const startingCustomReport = ref(false)

  const handleCustomReport = async (config: any) => {
    if (startingCustomReport.value) return
    startingCustomReport.value = true
    try {
      const reportId = await sendReport(JSON.stringify(config), (requestId) =>
        reportStore.generateReport('CUSTOM', config, requestId)
      )
      showConfigModal.value = false
      navigateTo(`/report/${reportId}`)
    } catch (error) {
      // Error handling is done in store. The dialog stays open with its settings.
    } finally {
      startingCustomReport.value = false
    }
  }

  const getReportTitle = (report: any): string => {
    if (report.templateId) {
      const template = templates.value.find((tpl) => tpl.id === report.templateId)
      if (template) return template.name
    }

    const type = report.type
    const config = REPORT_TYPE_CONFIG[type]
    if (config) {
      return t.value(config.labelKey, config.label)
    }
    return enumLabel(type)
  }

  const getReportIcon = (report: any): string => {
    if (report.templateId) {
      const template = templates.value.find((tpl) => tpl.id === report.templateId)
      if (template?.icon) return template.icon
    }

    return REPORT_TYPE_CONFIG[report.type]?.icon ?? 'i-ph-file-text-bold'
  }

  const getStatusLabel = (status: string) => {
    if (status === 'COMPLETED') return t.value('lifecycle_completed')
    if (status === 'PROCESSING') return t.value('lifecycle_processing')
    if (status === 'PENDING' || status === 'QUEUED') return t.value('lifecycle_pending')
    if (status === 'FAILED') return t.value('lifecycle_failed')
    return enumLabel(status)
  }

  const getStatusBadgeClass = (status: string) => {
    const baseClass = 'px-2 py-1 rounded text-xs font-medium'
    if (status === 'COMPLETED') return `${baseClass} bg-success/10 text-success`
    if (status === 'PROCESSING') return `${baseClass} bg-info/10 text-info`
    if (status === 'PENDING' || status === 'QUEUED')
      return `${baseClass} bg-warning/10 text-warning`
    if (status === 'FAILED') return `${baseClass} bg-error/10 text-error`
    return `${baseClass} bg-muted text-muted`
  }

  const formatDateRange = (report: any) => {
    // Calendar days stay as they are; the stored instants are read in the athlete's zone
    const format = report.coveredFrom ? formatDateUTC : baseFormatDate
    const startDateStr = format(report.coveredFrom || report.dateRangeStart, 'MMM d')
    const endDateStr = format(report.coveredTo || report.dateRangeEnd, 'MMM d, yyyy')
    return `${startDateStr} - ${endDateStr}`
  }
</script>
