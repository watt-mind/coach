import { getUserLocalDate } from '../date'
import { isTodaysAdviceObsolete } from '../recommendation-inputs'

export const OUTDATED_ADVICE_NOTE =
  'This advice is out of date: what it was made for has changed since. The app no longer shows it, and it cannot be accepted.'

/** Whether the app hides this advice from the athlete, because its day has changed. */
export async function isOutdatedAdvice(
  userId: string,
  advice: { date: Date; status: string } | null | undefined,
  timezone: string
) {
  if (advice?.status !== 'COMPLETED') return false
  const today = getUserLocalDate(timezone)
  return +new Date(advice.date) === +today && isTodaysAdviceObsolete(userId, today)
}
