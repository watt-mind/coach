import { useTranslate } from '@tolgee/vue'
import { shareOfThreshold, type WorkoutIdea } from '#shared/today-ideas'
import { createRepeatable } from '~/utils/repeatable-create'

/** Puts a workout, or a rest day, on today with one tap, and takes it back. */
export function useQuickAdd(today: () => string, onChanged: () => Promise<unknown>) {
  const { t } = useTranslate('dashboard')
  const { errorText } = useServerMessage()
  const { trackWidgetClick } = useAnalytics()
  const toast = useToast()
  const create = createRepeatable()
  /** What is being added: the key of an idea, or `rest`. */
  const adding = ref<string | null>(null)

  const keyOf = (idea: WorkoutIdea) => `${idea.source}:${idea.id}`

  const request = (url: string, method: 'POST' | 'PATCH' | 'DELETE', body?: object) =>
    $fetch<any, string & {}>(url, { method, body, timeout: 60_000 })

  function showError(error: unknown, title: string) {
    toast.add({ title: t.value(title), description: errorText(error), color: 'error' })
  }

  function offerUndo(title: string, undo: () => Promise<unknown>) {
    let started = false
    toast.add({
      title: t.value(title),
      color: 'success',
      icon: 'i-ph-check-circle-bold',
      duration: 10_000,
      actions: [
        {
          label: t.value('quick_add_undo'),
          color: 'neutral',
          variant: 'outline',
          onClick: async () => {
            if (started) return
            started = true
            try {
              await undo()
            } catch (error) {
              showError(error, 'quick_add_undo_failed')
            }
            await onChanged()
          }
        }
      ]
    })
  }

  /** Resolves to whether it is on the calendar now. */
  async function run(key: string, doneTitle: string, save: () => Promise<() => Promise<unknown>>) {
    if (adding.value) return false
    adding.value = key
    try {
      const undo = await save()
      await onChanged()
      offerUndo(doneTitle, undo)
      return true
    } catch (error) {
      showError(error, 'quick_add_failed')
      // It may be saved after all, or have changed somewhere else
      await onChanged()
      return false
    } finally {
      adding.value = null
    }
  }

  async function createToday(key: string, workout: object) {
    const date = today()
    const { workout: saved } = await create<any>(`${key}:${date}`, (creationId) =>
      request('/api/planned-workouts', 'POST', { creationId, date, ...workout })
    )
    return () => request(`/api/planned-workouts/${saved.id}`, 'DELETE')
  }

  function add(idea: WorkoutIdea) {
    trackWidgetClick('today_ideas', `add_${idea.source}`)
    const key = keyOf(idea)
    if (idea.source === 'plan') {
      return run(key, 'quick_add_moved', async () => {
        const [from, to] = [idea.day!, today()]
        const move = (date: string, sourceDate: string) =>
          request(`/api/planned-workouts/${idea.id}`, 'PATCH', { date, sourceDate })
        await move(to, from)
        return () => move(from, to)
      })
    }
    return run(key, 'quick_add_done', () =>
      createToday(key, {
        title: idea.title,
        description: idea.description ?? undefined,
        type: idea.type,
        category: idea.category ?? undefined,
        durationSec: idea.durationSec,
        tss: idea.tss ?? undefined,
        workIntensity: shareOfThreshold(idea.workIntensity) ?? undefined,
        structuredWorkout: idea.structuredWorkout ?? undefined,
        libraryTemplateId: idea.source === 'library' ? idea.id : undefined
      })
    )
  }

  function rest() {
    trackWidgetClick('today_ideas', 'rest')
    return run('rest', 'quick_add_rest_done', () =>
      createToday('rest', {
        title: t.value('training_recommendation_rest_day'),
        type: 'Rest',
        durationSec: 0
      })
    )
  }

  return { adding, keyOf, add, rest, forgetShown: create.forgetShown }
}
