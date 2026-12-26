/**
 * English texts the server stores with a record. They are recognised and translated when shown,
 * so that records written earlier read in the reader's language too.
 */
type Translate = (key: string, params?: Record<string, string>) => string

const UPLOAD_DESCRIPTION = /^Imported from (.+\.fit)$/i

/** A workout's description, with the note an uploaded file leaves translated (`workout` texts). */
export function workoutDescriptionText(description: string | null | undefined, t: Translate) {
  if (!description) return ''
  const file = UPLOAD_DESCRIPTION.exec(description)?.[1]
  return file ? t('detail_imported_from', { file }) : description
}

const PACING_STRATEGIES = ['even', 'positive_split', 'negative_split', 'insufficient_data']

/** The sentence under a pacing strategy, chosen by the strategy it was written for (`workout`). */
export function pacingDescriptionText(
  pacing: { strategy?: string | null; description?: string | null },
  t: Translate
) {
  const strategy = pacing.strategy || ''
  return PACING_STRATEGIES.includes(strategy)
    ? t(`pacing_desc_${strategy}`)
    : pacing.description || ''
}

/** A chat keeps this name until it gets a title of its own (`chat` texts). */
export function chatRoomName(name: string | null | undefined, t: Translate) {
  return name === 'New Chat' ? t('nav_new_chat') : name || ''
}

/** The last line shown for a chat, including the placeholder of one without messages (`chat`). */
export function chatPreviewText(content: string | null | undefined, t: Translate) {
  return content === 'Room created' ? t('room_created') : content || ''
}
