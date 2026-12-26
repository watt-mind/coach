export function useAiSettingsDraft<T extends Record<string, unknown>>(read: () => T) {
  const localSettings = ref({ ...read() }) as Ref<T>
  const changed = () =>
    Object.fromEntries(
      Object.entries(localSettings.value).filter(([key, value]) => value !== read()[key])
    ) as Partial<T>
  watch(
    () => ({ ...read() }),
    (next, previous) => {
      const edits = Object.entries(localSettings.value).filter(
        ([key, value]) => value !== previous[key]
      )
      localSettings.value = { ...next, ...Object.fromEntries(edits) }
    }
  )
  return { localSettings, changed }
}
