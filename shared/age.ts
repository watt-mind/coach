/** Completed years on the athlete's calendar day `today` (UTC midnight). A birth date is a day. */
export function ageOn(dob: Date | string | null | undefined, today: Date): number | null {
  if (!dob) return null
  const born = new Date(dob)
  const age = today.getUTCFullYear() - born.getUTCFullYear()
  if (Number.isNaN(age)) return null
  const month = today.getUTCMonth() - born.getUTCMonth()
  const isBeforeBirthday = month < 0 || (month === 0 && today.getUTCDate() < born.getUTCDate())
  return isBeforeBirthday ? age - 1 : age
}
