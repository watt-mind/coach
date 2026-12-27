import { today } from '@internationalized/date'
import { onMounted, onUnmounted, shallowRef, watch, type Ref } from 'vue'

/** Every open tab of a timezone sees midnight together, and each asks the server for the new day. */
export const MIDNIGHT_SPREAD_MS = 15000

function localDate(zone: string) {
  try {
    return { day: today(zone), zone }
  } catch {
    return { day: today('UTC'), zone: 'UTC' }
  }
}

/** Calendar cells and @db.Date values represent the athlete's day at UTC midnight. */
export function useZonedDay(timezone: Ref<string>) {
  const day = shallowRef(localDate(timezone.value).day.toDate('UTC'))
  let timer: ReturnType<typeof setTimeout>

  function refresh() {
    clearTimeout(timer)
    const { day: local, zone } = localDate(timezone.value)
    const next = local.add({ days: 1 }).toDate(zone)
    const date = local.toDate('UTC')
    if (+date !== +day.value) day.value = date
    const wait = Math.max(1, next.getTime() - Date.now())
    timer = setTimeout(onMidnight, wait + Math.random() * MIDNIGHT_SPREAD_MS)
  }

  function onMidnight() {
    // A hidden tab catches up when it is shown again
    if (document.visibilityState !== 'hidden') refresh()
  }

  function onVisibilityChange() {
    if (document.visibilityState === 'visible') refresh()
  }

  onMounted(() => {
    watch(timezone, refresh, { immediate: true })
    document.addEventListener('visibilitychange', onVisibilityChange)
  })
  onUnmounted(() => {
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', onVisibilityChange)
  })

  return day
}
