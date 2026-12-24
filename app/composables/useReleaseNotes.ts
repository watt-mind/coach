export const useReleaseNotes = () => {
  const STORAGE_KEY = 'coach-wattz-last-seen-release'

  // State
  const hasNewRelease = ref(false)
  const currentReleaseContent = ref<string | null>(null)
  const currentVersion = ref<string | null>(null)
  const isReleaseModalOpen = ref(false)
  const loading = ref(false)

  // Actions
  async function checkForNewRelease() {
    // Only run on client side because we need localStorage
    if (import.meta.server) return

    loading.value = true
    try {
      const release = await $fetch('/api/releases/current')
      if (!release) {
        hasNewRelease.value = false
        return
      }
      const { title, content } = release
      // Stored without the v, as in earlier versions of the app.
      const version = release.version.replace(/^v/, '')
      currentVersion.value = version

      const lastSeenVersion = localStorage.getItem(STORAGE_KEY)

      // If we haven't seen this version yet, mark as new
      if (lastSeenVersion !== version) {
        hasNewRelease.value = true
        currentReleaseContent.value = title ? `## ${title}\n\n${content}` : content
      } else {
        hasNewRelease.value = false
      }
    } catch (error) {
      console.error('Failed to check for release notes:', error)
      hasNewRelease.value = false
    } finally {
      loading.value = false
    }
  }

  function markAsSeen() {
    if (currentVersion.value) localStorage.setItem(STORAGE_KEY, currentVersion.value)
    hasNewRelease.value = false
    isReleaseModalOpen.value = false
  }

  function openReleaseModal() {
    isReleaseModalOpen.value = true
  }

  return {
    hasNewRelease,
    currentReleaseContent,
    isReleaseModalOpen,
    loading,
    checkForNewRelease,
    markAsSeen,
    openReleaseModal
  }
}
