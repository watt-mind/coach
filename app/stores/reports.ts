import { generationOutcome, GENERATION_FAILURE_STATUSES } from '~/utils/generation-outcome'
import { defineStore } from 'pinia'

export const useReportStore = defineStore('report', () => {
  const reports = ref<any[]>([])
  const hasMore = ref(false)
  const loadingMore = ref(false)
  const pageSize = 20
  const nextOffset = ref(0)
  const status = ref<'idle' | 'pending' | 'success' | 'error'>('idle')
  const generating = ref(false)
  const toast = useToast()
  const fetchPage = usePageFetch()
  const { t } = useAppTranslate('report')
  const { errorText } = useAppServerMessage()

  // Counts the reloads that started and those that replaced the list.
  let latestReload = 0
  let listVersion = 0

  // Cache for single reports
  const currentReport = ref<any>(null)

  async function fetchReports(append = false) {
    if (append && (loadingMore.value || !hasMore.value)) return
    if (append) loadingMore.value = true
    else status.value = 'pending'
    const offset = append ? nextOffset.value : 0
    const reload = append ? latestReload : ++latestReload
    const version = listVersion
    // A next page belongs to the list it continues, and only the newest reload replaces it.
    const outdated = () => (append ? version !== listVersion : reload !== latestReload)
    try {
      const data = await fetchPage('/api/reports', {
        query: { limit: pageSize + 1, offset }
      })
      if (outdated()) return
      if (!append) listVersion++
      const page = data.slice(0, pageSize)
      nextOffset.value = offset + page.length
      if (append) {
        const knownIds = new Set(reports.value.map((report) => report.id))
        for (const report of page) {
          if (knownIds.has(report.id)) continue
          knownIds.add(report.id)
          reports.value.push(report)
        }
      } else {
        reports.value = page
      }
      hasMore.value = data.length > pageSize
      status.value = 'success'
    } catch (error) {
      if (import.meta.server) throw error
      console.error('Error fetching reports:', error)
      if (outdated()) return
      if (append) toast.add({ title: t('list_error_title'), color: 'error' })
      else status.value = 'error'
    } finally {
      if (append) loadingMore.value = false
    }
  }

  async function fetchReport(id: string) {
    // Return cached if available
    if (currentReport.value?.id === id) return currentReport.value

    try {
      const data = await ($fetch as any)(`/api/reports/${id}`)
      currentReport.value = data
      return data
    } catch (error) {
      console.error(`Error fetching report ${id}:`, error)
      throw error
    }
  }

  // Background Task Monitoring
  const { refresh: refreshRuns } = useUserRuns()
  const { onTaskCompleted, onTaskFailed } = useUserRunsState()

  // Listeners for all report tasks
  const reportTasks = [
    'generate-report',
    'generate-custom-report',
    'analyze-last-3-workouts',
    'analyze-last-3-nutrition',
    'analyze-last-7-nutrition',
    'generate-weekly-report'
  ]

  reportTasks.forEach((taskId) => {
    async function finish(outcome: ReturnType<typeof generationOutcome>) {
      generating.value = false
      await fetchReports()
      if (outcome === 'skipped') return
      const success = outcome === 'success'
      toast.add({
        title: t(success ? 'store_ready' : 'store_failed'),
        description: t(success ? 'store_ready_desc' : 'store_failed_desc'),
        color: success ? 'success' : 'error',
        icon: success ? 'i-ph-check-circle-bold' : 'i-ph-warning-circle-bold'
      })
    }
    onTaskCompleted(taskId, (run) =>
      // Without a result nothing is announced, only the list is loaded again
      finish(run.resultUnknown ? 'skipped' : generationOutcome(run.output))
    )
    onTaskFailed(taskId, () => finish('failed'), { statuses: GENERATION_FAILURE_STATUSES })
  })

  // The profile is a report as well; the user store announces how it ended
  async function refreshProfileReport() {
    if (status.value !== 'idle') await fetchReports()
  }
  onTaskCompleted('generate-athlete-profile', refreshProfileReport)
  onTaskFailed('generate-athlete-profile', refreshProfileReport, {
    statuses: GENERATION_FAILURE_STATUSES
  })

  /** `requestId` stays the same when a request is repeated, so that one report is made. */
  async function generateReport(type: string, config?: any, requestId?: string) {
    generating.value = true
    try {
      const body: any = { type, ...(requestId ? { requestId } : {}) }

      // Handle templateId and other config
      if (config) {
        if (config.templateId) {
          body.templateId = config.templateId
          // Remove templateId from config to avoid nested duplication if needed
          const { templateId, ...rest } = config
          if (Object.keys(rest).length > 0) body.config = rest
        } else {
          body.config = config
        }
      }

      const result = (await ($fetch as any)('/api/reports/generate', {
        method: 'POST',
        timeout: 60_000,
        body
      })) as { reportId: string }
      refreshRuns()

      toast.add({
        title: t('store_started'),
        description: t('store_started_desc'),
        color: 'success',
        icon: 'i-ph-check-circle-bold'
      })

      // Refresh list to show new pending report
      await fetchReports()

      return result.reportId
    } catch (error: any) {
      generating.value = false

      if (error.statusCode === 429 || error.status === 429) {
        const { showQuotaPaywall } = useQuotaPaywall()
        await showQuotaPaywall({
          operation: error.data?.data?.operation ?? 'unified_report_generation',
          reason: 'quota_exceeded'
        })
        throw error
      }

      toast.add({
        title: t('store_failed'),
        description: errorText(error) || t('store_start_failed_desc'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
      throw error
    }
  }

  return {
    reports,
    nextOffset,
    hasMore,
    loadingMore,
    status,
    generating,
    currentReport,
    fetchReports,
    fetchReport,
    generateReport
  }
})
