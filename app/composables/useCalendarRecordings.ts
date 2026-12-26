import { computed, ref, shallowRef, watch, type Ref } from 'vue'

interface Recording {
  workoutId: string
}
export function useCalendarRecordings(
  month: Ref<string>,
  visible: Ref<string[]>,
  calendar?: Ref<unknown>
) {
  const cache = shallowRef<Record<string, Recording>>({})
  const pending = ref(new Set<string>())
  const failed = ref(new Set<string>())
  const streamsError = computed(() => visible.value.some((id) => failed.value.has(id)))
  const fresh = new Set<string>()
  // Totals of a part of the week would look complete. Known rows stay while they are refreshed.
  const streamsLoading = computed(() =>
    visible.value.some((id) => pending.value.has(id) && !cache.value[id])
  )
  const streamsMap = computed(() =>
    Object.fromEntries(
      visible.value.filter((id) => cache.value[id]).map((id) => [id, cache.value[id]!])
    )
  )
  const revision = () => calendar?.value
  watch(
    [month, revision],
    ([current], [previous]) => {
      if (current !== previous) cache.value = {}
      failed.value.clear()
      fresh.clear()
      pending.value = new Set()
    },
    { flush: 'sync' }
  )
  async function loadRecordings() {
    const batch = pending.value
    const ids = [...new Set(visible.value)].filter((id) => !fresh.has(id) && !batch.has(id))
    if (!ids.length) return
    ids.forEach((id) => {
      batch.add(id)
      failed.value.delete(id)
    })
    try {
      const rows = await $fetch<Recording[], string & {}>('/api/workouts/streams', {
        method: 'POST',
        body: { workoutIds: ids, zonesOnly: true, points: 150 }
      })
      if (batch !== pending.value) return
      rows.forEach((row) => fresh.add(row.workoutId))
      for (const id of ids) if (!fresh.has(id)) failed.value.add(id)
      cache.value = {
        ...cache.value,
        ...Object.fromEntries(rows.map((row) => [row.workoutId, row]))
      }
    } catch {
      if (batch === pending.value) ids.forEach((id) => failed.value.add(id))
    } finally {
      ids.forEach((id) => batch.delete(id))
    }
  }
  watch([month, visible, revision], loadRecordings, { immediate: true })
  return { streamsMap, streamsLoading, streamsError, retryStreams: loadRecordings }
}
