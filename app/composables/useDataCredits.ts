import type { InjectionKey } from 'vue'

const creditsKey: InjectionKey<ReturnType<typeof usePageCredits>> = Symbol('data-credits')

/** Called by the layout too, so that pages opened from the menu know the credit at once. */
export function usePageCredits() {
  const fetchPage = usePageFetch()
  // Under the title of most pages, so it has to be there from the start.
  return usePageData<{ garmin: boolean; strava: boolean }>('data-credits', () =>
    fetchPage('/api/profile/data-credits')
  )
}

/** A credit mounted later in the page can reuse the page's request. */
export function useDataCredits() {
  const parent = inject(creditsKey, null)
  if (parent) return parent

  const credits = usePageCredits()
  provide(creditsKey, credits)
  return credits
}
