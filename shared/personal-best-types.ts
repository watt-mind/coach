/**
 * Power and climbing records are kept per sport. Cycling has the plain types (`POWER_20M`,
 * `ELEVATION_GAIN`), running, wheelchair, handcycle and all other sports have a prefix
 * (`RUN_POWER_20M`, `OTHER_ELEVATION_GAIN`).
 */
const PREFIXED_SPORTS = ['RUN', 'WHEELCHAIR', 'HANDCYCLE', 'OTHER'] as const
const SPORT_RECORD = new RegExp(`^(?:(${PREFIXED_SPORTS.join('|')})_)?(POWER_\\w+|ELEVATION_GAIN)$`)

export type RecordSport = 'CYCLE' | (typeof PREFIXED_SPORTS)[number]

interface RecordType {
  type: string
  category: string
}

/** The sport and the plain type of a record that is kept per sport, null for all other types. */
export function parseSportRecordType(type: string) {
  const match = SPORT_RECORD.exec(type)
  if (!match) return null
  return { sport: (match[1] ?? 'CYCLE') as RecordSport, baseType: match[2]! }
}

export function sportRecordType(baseType: string, category: string) {
  if (category === 'CYCLE') return baseType
  const sport = PREFIXED_SPORTS.find((name) => name === category) ?? 'OTHER'
  return `${sport}_${baseType}`
}

/** The plain types used to hold the best of all sports, so stored ones can be from another sport. */
export function isMisfiledRecord({ type, category }: RecordType) {
  return category !== 'CYCLE' && parseSportRecordType(type)?.sport === 'CYCLE'
}

/**
 * Names stored records by their own sport. The best of all sports is also the best of its own
 * sport, so a misfiled record is right under the other name.
 */
export function withSportRecordTypes<T extends RecordType>(records: T[]): T[] {
  const types = new Set(records.map((record) => record.type))
  return records.flatMap((record) => {
    if (!isMisfiledRecord(record)) return [record]
    const type = sportRecordType(record.type, record.category)
    return types.has(type) ? [] : [{ ...record, type }]
  })
}

export const RUN_DISTANCE_TYPE = /^RUN_(400M|1K|1MI|5K|10K|HM|MARATHON)$/
