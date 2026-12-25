import { ref } from 'vue'

/** Whether the open structure editor has edits that were not saved. Only one is open at a time. */
export const hasStructureDraft = ref(false)
