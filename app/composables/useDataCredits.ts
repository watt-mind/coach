import type { InjectionKey } from 'vue'

const creditsKey: InjectionKey<ReturnType<typeof usePageCredits>> = Symbol('data-credits')

function usePageCredits() {
  return useFetch<{ garmin: boolean; strava: boolean }>('/api/profile/data-credits', {
    key: 'data-credits',
    lazy: true,
    server: false
  })
}

/** A credit mounted later in the page can reuse the page's request. */
export function useDataCredits() {
  const parent = inject(creditsKey, null)
  if (parent) return parent

  const credits = usePageCredits()
  provide(creditsKey, credits)
  return credits
}
