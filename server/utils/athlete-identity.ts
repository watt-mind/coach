export interface AthleteIdentity {
  name?: string | null
  nickname?: string | null
}

/** What the coach calls the athlete: the nickname they chose, otherwise their first name. */
export function getPreferredAthleteName(athlete?: AthleteIdentity | null): string {
  return athlete?.nickname?.trim() || athlete?.name?.trim().split(/\s+/)[0] || 'Athlete'
}

/**
 * The lines about the athlete's name for a prompt that also holds workout titles and earlier
 * reports. Without them the model has taken a village in a workout title for the athlete's name.
 */
export function formatAthleteIdentity(athlete?: AthleteIdentity | null): string {
  const name = athlete?.name?.trim()
  const nickname = athlete?.nickname?.trim()
  const address =
    name || nickname
      ? `If you address the athlete by name, use only "${getPreferredAthleteName(athlete)}".`
      : 'The name of the athlete is unknown, so do not address them by name.'

  return [
    ...(name ? [`- Name: ${name}`] : []),
    ...(nickname ? [`- Nickname: ${nickname}`] : []),
    `- ${address} Names in workout titles, notes, places or earlier reports are not the athlete's name.`
  ].join('\n')
}
