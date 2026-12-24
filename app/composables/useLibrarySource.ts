import { useTranslate } from '@tolgee/vue'
import { useStorage } from '@vueuse/core'
import { useCoachingStore } from '~/stores/coaching'

export type LibrarySource = 'athlete' | 'coach' | 'all'

export function useLibrarySource(
  storageKey = 'default',
  options?: {
    includeAll?: boolean
    itemLabel?: 'workouts' | 'plans' | 'exercises'
  }
) {
  const coachingStore = useCoachingStore()
  const { t } = useTranslate('library')
  const includeAll = options?.includeAll !== false
  const itemLabel = options?.itemLabel || 'library'

  const fallbackSource = computed<LibrarySource>(() =>
    coachingStore.isCoachingMode ? 'coach' : 'athlete'
  )
  const source = useStorage<LibrarySource>(`library-source:${storageKey}`, fallbackSource.value)

  watchEffect(() => {
    if (!coachingStore.isCoachingMode && source.value !== 'athlete') {
      source.value = 'athlete'
    }
  })

  const optionsList = computed(() => {
    if (!coachingStore.isCoachingMode) {
      return [{ label: t.value(`source_my_${itemLabel}`), value: 'athlete' as const }]
    }

    return [
      { label: t.value(`source_coach_${itemLabel}`), value: 'coach' as const },
      { label: t.value(`source_athlete_${itemLabel}`), value: 'athlete' as const },
      ...(includeAll ? [{ label: t.value('source_both'), value: 'all' as const }] : [])
    ]
  })

  return {
    source,
    options: optionsList,
    isCoachingMode: computed(() => coachingStore.isCoachingMode)
  }
}
