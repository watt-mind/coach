import { ref } from 'vue'

/** Whether the open structure editor has edits that were not saved. Only one is open at a time. */
export const hasStructureDraft = ref(false)

/** The answer the open question about unsaved edits waits for. */
export const discardQuestion = ref<((discard: boolean) => void) | null>(null)

export function answerStructureDiscard(discard: boolean) {
  discardQuestion.value?.(discard)
  discardQuestion.value = null
}

/** Whether the structure editor may close. Asks first when it has unsaved edits. */
export function confirmStructureDiscard(): Promise<boolean> {
  if (!hasStructureDraft.value) return Promise.resolve(true)
  answerStructureDiscard(false)
  return new Promise((resolve) => {
    discardQuestion.value = resolve
  })
}
