/**
 * What an athlete logged. Illness and general notes have no category of their own: both are
 * stored as FATIGUE and told apart from it by the type of the event.
 */
export function journeyEventKind(event: { category: string; eventType?: string | null }): string {
  // Older muscle pain entries also covered ordinary soreness.
  if (event.category === 'MUSCLE_PAIN' && event.eventType === 'WELLNESS_CHECK') return 'INJURY'
  if (event.category === 'FATIGUE') {
    if (event.eventType === 'WELLNESS_CHECK') return 'ILLNESS'
    if (event.eventType === 'RECOVERY_NOTE') return 'NOTE'
  }
  return event.category
}

export function isUnwellEvent(event: { category: string; eventType?: string | null }): boolean {
  const kind = journeyEventKind(event)
  return kind === 'ILLNESS' || kind === 'INJURY'
}
