import { listReleaseNotes } from '../../utils/release-notes'

/** The notes of the newest release, for the "What's new" message in the app. */
export default defineEventHandler(async () => {
  const [newest] = await listReleaseNotes()
  return newest ?? null
})
