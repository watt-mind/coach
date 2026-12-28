import { onUnmounted } from 'vue'
import { useComponentInterval } from './useComponentInterval'

/** Poll while visible and restart the interval from the first check on return. */
export function useVisiblePolling() {
  const timer = useComponentInterval()
  let onVisibilityChange: (() => void) | undefined
  let refresh: (() => Promise<void>) | undefined

  function stop() {
    timer.stop()
    if (onVisibilityChange) document.removeEventListener('visibilitychange', onVisibilityChange)
    onVisibilityChange = undefined
    refresh = undefined
  }

  function start(check: (resumed: boolean) => Promise<void>, delay: number) {
    stop()
    if (timer.isDisposed()) return
    let pending = false
    let missed = false

    async function tick() {
      if (document.hidden) {
        missed = true
        return
      }
      if (pending) return
      pending = true
      const resumed = missed
      missed = false
      try {
        await check(resumed)
      } finally {
        pending = false
      }
    }

    refresh = tick
    onVisibilityChange = () => {
      if (document.hidden) return
      missed = true
      timer.start(tick, delay)
      void tick()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    timer.start(tick, delay)
  }

  onUnmounted(stop)
  return { start, stop, isActive: () => Boolean(refresh), refresh: () => refresh?.() }
}
