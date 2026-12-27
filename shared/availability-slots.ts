const START_TIME = /^([01]?\d|2[0-3]):[0-5]\d/

/** Whether a workout can be planned in a training slot: it needs a start time and a duration. */
export function isUsableSlot(slot: any): boolean {
  return (
    typeof slot?.startTime === 'string' &&
    START_TIME.test(slot.startTime) &&
    Number(slot.duration) > 0
  )
}
