/**
 * Whether something has been open since the page was entered. A dialog behind it is loaded on
 * demand but then stays, with its answers, its closing animation and the tasks it waits for.
 */
export function useOpenedOnce(isOpen: Ref<boolean>) {
  const hasOpened = ref(isOpen.value)
  watch(
    isOpen,
    (open) => {
      if (open) hasOpened.value = true
    },
    { flush: 'sync' }
  )
  return hasOpened
}
