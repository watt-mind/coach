/** Counts up when the data of Today changed, for the cards there that load their own. */
export function useTodayVersion() {
  return useState('today-data-version', () => 0)
}
