/** Windows can overlap or touch, but a logged item is credited to only one of them. */
const CREDIT_PRIORITY = ['INTRA_WORKOUT', 'PRE_WORKOUT', 'POST_WORKOUT', 'TRANSITION']

const creditRank = (type: string) => {
  const rank = CREDIT_PRIORITY.indexOf(type)
  return rank === -1 ? CREDIT_PRIORITY.length : rank
}

/** The window that food eaten at this time counts for. The end of a window is not part of it. */
export function creditedWindow<
  T extends { type: string; startTime: string | Date; endTime: string | Date }
>(windows: T[], at: Date): T | undefined {
  const startOf = (window: T) => new Date(window.startTime).getTime()
  return windows
    .filter((window) => {
      const time = at.getTime()
      return time >= startOf(window) && time < new Date(window.endTime).getTime()
    })
    .sort((a, b) => creditRank(a.type) - creditRank(b.type) || startOf(a) - startOf(b))[0]
}
