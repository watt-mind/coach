/**
 * A stream for a chart, at the length it was recorded, with null where there is no reading. Heart
 * rate streams hold 0 while the sensor sent nothing; in the other streams 0 is a value.
 */
export function toStreamReadings(stream: unknown, field: string): (number | null)[] {
  if (!Array.isArray(stream)) return []
  return stream.map((value) => {
    if (value === null || value === undefined || value === '') return null
    const numeric = Number(value)
    if (!Number.isFinite(numeric) || (field === 'heartrate' && numeric <= 0)) return null
    return numeric
  })
}

export const hasReading = (values: (number | null)[]) => values.some((value) => value !== null)
