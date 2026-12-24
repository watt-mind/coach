import type { ReleaseNote } from '#shared/release-notes'

export const useReleaseNotes = () => {
  const STORAGE_KEY = 'coach-wattz-last-seen-release'

  // Shared: the dashboard menu opens the message that another component shows.
  const hasNewRelease = useState('release-notes-new', () => false)
  const currentRelease = useState<ReleaseNote | null>('release-notes-current', () => null)
  const isReleaseModalOpen = useState('release-notes-open', () => false)
  const loading = useState('release-notes-loading', () => false)

  /** Stored without the v, as in earlier versions of the app. */
  const seenValue = (release: ReleaseNote) => release.version.replace(/^v/, '')

  async function checkForNewRelease() {
    // localStorage only exists in the browser.
    if (import.meta.server) return

    loading.value = true
    try {
      const release = await $fetch('/api/releases/current')
      currentRelease.value = release
      hasNewRelease.value = !!release && localStorage.getItem(STORAGE_KEY) !== seenValue(release)
    } catch (error) {
      console.error('Failed to check for release notes:', error)
      hasNewRelease.value = false
    } finally {
      loading.value = false
    }
  }

  function markAsSeen() {
    if (currentRelease.value) {
      localStorage.setItem(STORAGE_KEY, seenValue(currentRelease.value))
    }
    hasNewRelease.value = false
    isReleaseModalOpen.value = false
  }

  function openReleaseModal() {
    isReleaseModalOpen.value = true
  }

  return {
    hasNewRelease,
    currentRelease,
    isReleaseModalOpen,
    loading,
    checkForNewRelease,
    markAsSeen,
    openReleaseModal
  }
}
