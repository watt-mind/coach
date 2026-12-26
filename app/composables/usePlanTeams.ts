export function usePlanTeams(planId: () => string | undefined) {
  const teams = ref<{ id: string; label: string }[]>([])
  const loadingTeams = ref(false)
  async function fetchTeams() {
    loadingTeams.value = true
    try {
      const data: any = await $fetch<any, string & {}>('/api/coaching/teams', {
        query: { planId: planId() }
      })
      teams.value = (Array.isArray(data) ? data : [])
        .filter((entry: any) => entry?.team?.id || entry?.id)
        .map((entry: any) => ({
          id: entry.team?.id ?? entry.id,
          label: entry.team?.name ?? entry.name
        }))
    } catch (e) {
      console.error('Failed to fetch teams', e)
    } finally {
      loadingTeams.value = false
    }
  }

  return { teams, loadingTeams, fetchTeams }
}
