/**
 * What an athlete logged. Illness and general notes have no category of their own: both are
 * stored as FATIGUE and told apart from it by the type of the event.
 */
export function journeyEventKind(event: { category: string; eventType?: string | null }): string {
  if (event.category === 'FATIGUE') {
    if (event.eventType === 'WELLNESS_CHECK') return 'ILLNESS'
    if (event.eventType === 'RECOVERY_NOTE') return 'NOTE'
  }
  return event.category
}
