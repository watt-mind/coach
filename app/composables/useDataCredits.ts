/** Whose data is among the athlete's data and has to be credited on views that combine it. */
export function useDataCredits() {
  return useFetch<{ garmin: boolean; strava: boolean }>('/api/profile/data-credits', {
    key: 'data-credits',
    lazy: true,
    server: false
  })
}
