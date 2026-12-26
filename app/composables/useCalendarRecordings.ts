import { computed, ref, shallowRef, watch, type Ref } from 'vue'

interface Recording {
  workoutId: string
}
export function useCalendarRecordings(month: Ref<string>, visible: Ref<string[]>) {
  const cache = shallowRef<Record<string, Recording>>({})
  const pending = ref(new Set<string>())
  const streamsLoading = computed(() => visible.value.some((id) => pending.value.has(id)))
  const streamsMap = computed(() =>
    Object.fromEntries(
      visible.value.filter((id) => cache.value[id]).map((id) => [id, cache.value[id]!])
    )
  )
  watch(
    month,
    () => {
      cache.value = {}
      pending.value = new Set()
    },
    { flush: 'sync' }
  )
  watch(
    [month, visible],
    async () => {
      const batch = pending.value
      const ids = [...new Set(visible.value)].filter((id) => !cache.value[id] && !batch.has(id))
      if (!ids.length) return
      ids.forEach((id) => batch.add(id))
      try {
        const rows = await $fetch<Recording[], string & {}>('/api/workouts/streams', {
          method: 'POST',
          body: { workoutIds: ids, zonesOnly: true, points: 150 }
        })
        if (batch !== pending.value) return
        cache.value = {
          ...cache.value,
          ...Object.fromEntries(rows.map((row) => [row.workoutId, row]))
        }
      } catch (error) {
        console.error('Error fetching calendar recordings', error)
      } finally {
        ids.forEach((id) => batch.delete(id))
      }
    },
    { immediate: true }
  )
  return { streamsMap, streamsLoading }
}
