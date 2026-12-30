import type { Ref } from 'vue'

/**
 * useAsyncData drops its data when a request fails. This keeps what was last loaded, as long as it
 * belongs to the same key.
 */
export function useLastLoaded<T>(data: Ref<T | null | undefined>, key: () => string) {
  const last = shallowRef<{ key: string; value: T }>()
  watch(
    data,
    (value) => {
      if (value) last.value = { key: key(), value }
    },
    { immediate: true, flush: 'sync' }
  )
  return computed(() => (last.value?.key === key() ? last.value.value : undefined))
}
