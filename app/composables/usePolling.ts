import { getCurrentScope, onScopeDispose } from 'vue'

export const usePolling = () => {
  let activeTimer: ReturnType<typeof setTimeout> | null = null
  let isStopped = false

  const stop = () => {
    isStopped = true
    if (activeTimer !== null) {
      clearTimeout(activeTimer)
      activeTimer = null
    }
  }

  if (getCurrentScope()) {
    onScopeDispose(stop)
  }

  const poll = async <T>(
    fetchFn: () => Promise<T>,
    checkFn: (data: T) => boolean,
    options: {
      interval?: number
      maxAttempts?: number
      onSuccess?: (data: T) => void
      onMaxAttemptsReached?: () => void
      onError?: (error: any) => void
    } = {}
  ) => {
    const { interval = 5000, maxAttempts = 15, onSuccess, onMaxAttemptsReached, onError } = options

    stop()
    isStopped = false

    let attempts = 0

    const scheduleNext = () => {
      if (isStopped) return
      activeTimer = setTimeout(executePoll, interval)
    }

    const executePoll = async () => {
      activeTimer = null
      if (isStopped) return
      attempts++
      try {
        const data = await fetchFn()
        if (isStopped) return

        if (checkFn(data)) {
          if (onSuccess) onSuccess(data)
          return
        }

        if (attempts >= maxAttempts) {
          if (onMaxAttemptsReached) onMaxAttemptsReached()
          return
        }

        scheduleNext()
      } catch (error) {
        if (isStopped) return
        if (onError) onError(error)
        else console.error('Polling error:', error)

        if (attempts >= maxAttempts) {
          if (onMaxAttemptsReached) onMaxAttemptsReached()
          return
        }

        scheduleNext()
      }
    }

    // Start polling after initial delay
    scheduleNext()
  }

  return {
    poll,
    stop
  }
}
