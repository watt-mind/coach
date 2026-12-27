const DAY_MS = 24 * 60 * 60 * 1000

/** What the clocks of a zone show at an instant, as if it were UTC. */
function wallClockAt(ms: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  }).formatToParts(ms)
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((item) => item.type === type)!.value)
  return Date.UTC(
    part('year'),
    part('month') - 1,
    part('day'),
    part('hour'),
    part('minute'),
    part('second')
  )
}

/**
 * The moment the clocks of a zone show a day (YYYY-MM-DD) and time (HH:mm or HH:mm:ss): the
 * first one where they are turned back over it, null where they skip it.
 */
export function localTimeInstant(day: string, time: string, timeZone: string): Date | null {
  const wall = Date.parse(`${day}T${time}Z`)
  // The offsets in effect before and after a change that could fall on this time
  const [first] = [wall - DAY_MS, wall + DAY_MS]
    .map((near) => wall - (wallClockAt(near, timeZone) - near))
    .filter((instant) => wallClockAt(instant, timeZone) === wall)
    .sort((a, b) => a - b)
  return first === undefined ? null : new Date(first)
}
