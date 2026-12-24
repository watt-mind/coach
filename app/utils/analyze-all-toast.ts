/** The toast for a bulk analysis request that started nothing. */
export function analyzeAllIdleToast(response: { failed?: number; quotaRemaining?: number | null }) {
  if ((response.failed ?? 0) > 0) {
    return {
      key: 'analyzing_failed_title',
      color: 'error',
      icon: 'i-ph-warning-circle-bold'
    } as const
  }
  return {
    key: response.quotaRemaining === 0 ? 'analyze_all_quota_reached' : 'analyze_all_nothing_new',
    color: 'info',
    icon: 'i-ph-info-bold'
  } as const
}
