import type { InjectionKey } from 'vue'

const athleteDayKey: InjectionKey<ReturnType<typeof createAthleteDay>> = Symbol('athleteDay')

export function useActingAsUserId() {
  const coaching = useCoachingStore()
  const impersonation = useCookie<{ impersonatedUserId?: string }>('auth.impersonation_meta', {
    readonly: true
  })
  return computed(() => impersonation.value?.impersonatedUserId || coaching.actingAsUserId)
}

function createAthleteDay() {
  const user = useUserStore()
  const { timezone: accountZone } = useFormat()
  const actingAs = useActingAsUserId()
  const timezone = computed<string>(() => {
    if (user.profile?.timezone) return user.profile.timezone
    if (actingAs.value) return 'UTC'
    return accountZone.value
  })
  const localDay = useZonedDay(timezone)
  const dayKey = computed(() => localDay.value.toISOString().slice(0, 10))
  return { timezone, localDay, dayKey, actingAs }
}

/** Share the page's midnight timer with its cards and dialogs, scoped to this component tree. */
export function useAthleteDay() {
  const parent = inject(athleteDayKey, null)
  if (parent) return parent
  const day = createAthleteDay()
  provide(athleteDayKey, day)
  return day
}
