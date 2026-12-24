import { onUnmounted } from 'vue'

/**
 * A `setInterval` owned by the calling component: starting replaces the running timer,
 * unmounting clears it, and nothing can start afterwards (e.g. once an `await` resolves).
 * Start it from client-only code, because the server never unmounts a component.
 */
export function useComponentInterval() {
  let timer: ReturnType<typeof setInterval> | null = null
  let disposed = false

  function stop() {
    if (timer === null) return
    clearInterval(timer)
    timer = null
  }

  function start(callback: () => void, delayMs: number) {
    stop()
    if (!disposed) timer = setInterval(callback, delayMs)
  }

  onUnmounted(() => {
    disposed = true
    stop()
  })

  return { start, stop, isDisposed: () => disposed }
}
