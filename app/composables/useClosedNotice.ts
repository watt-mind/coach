const DAY_SECONDS = 24 * 60 * 60

/**
 * Remembers in a cookie that this athlete closed a notice, so that the server leaves it out too
 * and it doesn't show up for a moment on every visit.
 *
 * `wasClosedBefore` reads what older versions kept in localStorage.
 */
export function useClosedNotice(
  name: string,
  { days = 365, wasClosedBefore }: { days?: number; wasClosedBefore?: () => boolean } = {}
) {
  const { data: session } = useAuth()
  const userId = computed(() => (session.value?.user as { id?: string } | undefined)?.id)
  const cookie = useCookie<string | null>(`cw-closed-${name}`, {
    maxAge: days * DAY_SECONDS,
    sameSite: 'lax'
  })
  const isClosed = computed(() => Boolean(userId.value) && cookie.value === userId.value)

  function close() {
    cookie.value = userId.value ?? null
  }

  onMounted(() => {
    try {
      if (!isClosed.value && wasClosedBefore?.()) close()
    } catch {
      // Without localStorage nothing was remembered
    }
  })

  return { isClosed, close }
}
