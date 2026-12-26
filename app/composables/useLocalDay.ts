import { today } from '@internationalized/date'
import { onMounted, onUnmounted, shallowRef, watch, type Ref } from 'vue'

/** Calendar cells and @db.Date values represent the athlete's day at UTC midnight. */
export function useLocalDay(timezone: Ref<string>) {
  const day = shallowRef(today(timezone.value).toDate('UTC'))
  let timer: ReturnType<typeof setTimeout>

  function refresh() {
    clearTimeout(timer)
    const local = today(timezone.value)
    const next = local.add({ days: 1 }).toDate(timezone.value)
    const date = local.toDate('UTC')
    if (+date !== +day.value) day.value = date
    timer = setTimeout(refresh, Math.max(1, next.getTime() - Date.now()))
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
