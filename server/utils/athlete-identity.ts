export interface AthleteIdentity {
  name?: string | null
  nickname?: string | null
}

/** A name on one line that cannot end the quotes it is put in below. */
const cleanName = (name?: string | null) => name?.replaceAll('"', '').replace(/\s+/g, ' ').trim()

/** What the coach calls the athlete: the nickname they chose, otherwise their first name. */
export function getPreferredAthleteName(athlete?: AthleteIdentity | null): string {
  return cleanName(athlete?.nickname) || cleanName(athlete?.name)?.split(' ')[0] || 'Athlete'
}

/**
 * The lines about the athlete's name for a prompt that also holds workout titles and earlier
 * reports. Without them the model has taken a village in a workout title for the athlete's name.
 */
export function formatAthleteIdentity(athlete?: AthleteIdentity | null): string {
  const name = cleanName(athlete?.name)
  const nickname = cleanName(athlete?.nickname)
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
