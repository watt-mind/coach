type Athlete = { id: string; name?: string | null; email?: string | null }

/** Use the whole roster so that filtering out one namesake doesn't change the other's label. */
export function athleteLabels(athletes: Athlete[], fallback: string) {
  const counts = new Map<string, number>()
  for (const athlete of athletes) {
    const name = athlete.name?.trim().toLowerCase()
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1)
  }

  return new Map(
    athletes.map(({ id, name, email }) => {
      const label = name?.trim()
      if (!label) return [id, email || fallback]
      const shared = (counts.get(label.toLowerCase()) ?? 0) > 1
      return [id, shared && email ? `${label} (${email})` : label]
    })
  )
}
