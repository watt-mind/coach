function toUtcDate(date: Date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
}

export function startOfWeekUtc(date: Date) {
  const normalized = toUtcDate(date)
  const day = normalized.getUTCDay()
  const diffToMonday = day === 0 ? -6 : 1 - day
  normalized.setUTCDate(normalized.getUTCDate() + diffToMonday)
  return normalized
}
