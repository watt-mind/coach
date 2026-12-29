import { isPlannedNote } from '../../shared/planned-note'

export function assertSessionAction(session: { type?: string | null; category?: string | null }) {
  if (isPlannedNote(session))
    throw createError({
      statusCode: 409,
      message: 'A calendar note cannot be completed or skipped.'
    })
}
