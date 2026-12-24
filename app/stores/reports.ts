import { defineStore } from 'pinia'

export const useReportStore = defineStore('report', () => {
  const reports = ref<any[]>([])
  const status = ref<'idle' | 'pending' | 'success' | 'error'>('idle')
  const generating = ref(false)
  const toast = useToast()

  // Cache for single reports
  const currentReport = ref<any>(null)

  async function fetchReports() {
    status.value = 'pending'
    try {
      const data = await ($fetch as any)('/api/reports')
      reports.value = data || []
      status.value = 'success'
    } catch (error) {
      console.error('Error fetching reports:', error)
      status.value = 'error'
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
    onTaskCompleted(taskId, async () => {
      await fetchReports()
      generating.value = false
      toast.add({
        title: 'Report Ready',
        description: 'Your report has been generated successfully.',
        color: 'success',
        icon: 'i-heroicons-check-circle'
      })
    })

    onTaskFailed(taskId, async (run) => {
      generating.value = false
      toast.add({
        title: 'Report Generation Failed',
        description: run.error?.message || 'Report generation failed',
        color: 'error',
        icon: 'i-heroicons-exclamation-circle'
      })
    })
  })

  async function generateReport(type: string, config?: any) {
    generating.value = true
    try {
      const body: any = { type }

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
        body
      })) as { reportId: string }
      refreshRuns()

      toast.add({
        title: 'Report Generation Started',
        description: 'Your report is being generated. This may take a minute.',
        color: 'success',
        icon: 'i-heroicons-check-circle'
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
        title: 'Generation Failed',
        description: error.data?.message || error.message || 'Failed to start report generation',
        color: 'error',
        icon: 'i-heroicons-exclamation-circle'
      })
      throw error
    }
  }

  return {
    reports,
    status,
    generating,
    currentReport,
    fetchReports,
    fetchReport,
    generateReport
  }
})
