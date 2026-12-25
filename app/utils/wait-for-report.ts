/**
 * Resolves once the report is no longer being generated. It also resolves when the report cannot be
 * read or `timeoutMs` passes, so that whatever waits for it goes ahead either way.
 */
export function waitForReport(
  reportId: string,
  fetchReport: (reportId: string) => Promise<{ status?: string }>,
  { intervalMs = 3000, timeoutMs = 90_000 } = {}
): Promise<void> {
  return new Promise((resolve) => {
    let next: ReturnType<typeof setTimeout>
    let done = false
    const finish = () => {
      done = true
      clearTimeout(next)
      clearTimeout(deadline)
      resolve()
    }
    const deadline = setTimeout(finish, timeoutMs)

    const check = async () => {
      try {
        const { status } = await fetchReport(reportId)
        if (done) return
        if (!['PENDING', 'QUEUED', 'PROCESSING'].includes(status ?? '')) return finish()
        next = setTimeout(check, intervalMs)
      } catch {
        finish()
      }
    }
    next = setTimeout(check, intervalMs)
  })
}
