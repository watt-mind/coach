import { useIntervalFn } from '@vueuse/core'
import { useTranslate } from '@tolgee/vue'

const CHECKIN_MESSAGES = [
  'checkin_loading_recovery',
  'checkin_loading_training',
  'checkin_loading_events',
  'checkin_loading_questions'
]

/** Says in turn what the daily check-in is doing while its questions are written. */
export function useLoadingMessages(interval = 4000) {
  const { t } = useTranslate('dashboard')
  const index = ref(0)
  const message = computed(() => t.value(CHECKIN_MESSAGES[index.value]!))

  const { pause, resume } = useIntervalFn(
    () => {
      index.value = (index.value + 1) % CHECKIN_MESSAGES.length
    },
    interval,
    { immediate: false }
  )

  const start = () => {
    index.value = 0
    resume()
  }

  return { message, start, stop: pause }
}
