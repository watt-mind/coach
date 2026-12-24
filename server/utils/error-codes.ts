import { findServerMessage } from '../../shared/server-messages'

/**
 * Puts the stable code of a known message on an error as `data.code`, next to the unchanged
 * message. A code the thrower set, and a `data` that is not an object, stay as they are.
 */
export function addErrorCode(error: any) {
  // Nitro sends neither message nor data of these, so there is nothing to label.
  if (!error || error.unhandled || error.fatal) return

  const data = error.data
  if (data !== undefined && (typeof data !== 'object' || !data || Array.isArray(data))) return
  if (data?.code) return

  const match = findServerMessage(error.message || error.statusMessage)
  if (!match) return

  error.data = { ...data, ...match }
}
