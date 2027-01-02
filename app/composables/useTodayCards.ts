import type { TodayIdeas } from '#shared/today-ideas'

/**
 * What the cards on Today that load for themselves show. Each card and the page call the same
 * function: the page to start all of them together, the card to show the answer.
 */

export interface DashboardSystemMessage {
  id: string
  title?: string | null
  content?: string | null
  type?: string | null
  targetUrl?: string | null
  actionLabel?: string | null
}

export function useTodaySystemMessage() {
  const fetchPage = usePageFetch()
  const message = usePageState<DashboardSystemMessage | null>('today:message', () => null)
  const html = usePageState('today:message-html', () => '')
  const load = usePageLoad('today:message', async () => {
    const answer = (await fetchPage('/api/system-messages/latest')).message
    if (answer?.content) {
      const { marked } = await import('marked')
      html.value = marked.parse(answer.content) as string
    } else {
      html.value = ''
    }
    message.value = answer
  })
  return { message, html, load }
}

export function useTodayAiConsent() {
  const fetchPage = usePageFetch()
  const consent = usePageState<{ granted: boolean | null; version: string | null } | null>(
    'today:ai-consent',
    () => null
  )
  const load = usePageLoad('today:ai-consent', async () => {
    consent.value = await fetchPage('/api/user/ai-consent')
  })
  return { consent, load }
}

export function useTodayEmailNotice() {
  const fetchPage = usePageFetch()
  const notice = usePageState<{ show?: boolean; dailyChosen?: boolean } | null>(
    'today:email-notice',
    () => null
  )
  const load = usePageLoad('today:email-notice', async () => {
    notice.value = await fetchPage('/api/profile/email-notice')
  })
  return { notice, load }
}

export function useTodayPlanProposal<T>(day: string) {
  const fetchPage = usePageFetch()
  const proposal = usePageState<T | null>(`today:proposal:${day}`, () => null)
  const load = usePageLoad(`today:proposal:${day}`, async () => {
    proposal.value = (await fetchPage('/api/plan-proposals/current')).proposal
  })
  return { proposal, load }
}

export function useTodayWellness() {
  const fetchPage = usePageFetch()
  const { getUserLocalDate } = useFormat()
  const userStore = useUserStore()
  const wellness = usePageState<any[]>('today:wellness', () => [])
  const baselineDays = computed(
    () => userStore.user?.dashboardSettings?.fitnessCharts?.hrvRhrDual?.baselineDays || 30
  )
  const loadFailed = ref(false)

  const load = usePageLoad('today:wellness', async () => {
    const endDate = getUserLocalDate()
    const startDate = new Date(endDate)
    startDate.setUTCDate(endDate.getUTCDate() - baselineDays.value)
    try {
      wellness.value = await fetchPage('/api/wellness', {
        query: { startDate: startDate.toISOString(), endDate: endDate.toISOString() }
      })
      loadFailed.value = false
    } catch (error) {
      if (import.meta.server) throw error
      // Numbers that are already there stay; without any, a failure must not read as "no data".
      loadFailed.value = !wellness.value.length
      throw error
    }
  })
  return { wellness, baselineDays, loadFailed, load }
}

/** What a day without a planned workout offers, and what was recorded on it without a plan. */
export function useTodayIdeas(day: string) {
  const fetchPage = usePageFetch()
  const today = usePageState<TodayIdeas | null>(`today:ideas:${day}`, () => null)
  // Shared, because the page starts the load that the card waits for
  const loadFailed = usePageState(`today:ideas:${day}:failed`, () => false)
  const load = usePageLoad(`today:ideas:${day}`, async () => {
    try {
      today.value = await fetchPage('/api/workouts/today-ideas')
      loadFailed.value = false
    } catch (error) {
      // The card works without them
      if (import.meta.client) loadFailed.value = true
      throw error
    }
  })
  return { today, loadFailed, load }
}

/** Starts the loads of the cards together. */
export function useTodayCards(day: string) {
  return Promise.all([
    useTodaySystemMessage().load,
    useTodayAiConsent().load,
    useTodayEmailNotice().load,
    useTodayPlanProposal(day).load,
    useTodayWellness().load,
    useTodayIdeas(day).load
  ])
}
