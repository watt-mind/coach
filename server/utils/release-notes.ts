import { compareReleases, parseReleaseNote, type ReleaseNote } from '../../shared/release-notes'

/**
 * All release notes, newest first. They are read from the server bundle (`serverAssets` in
 * nuxt.config.ts), because the production image doesn't contain the `public` folder.
 */
export async function listReleaseNotes(): Promise<ReleaseNote[]> {
  const storage = useStorage('assets:releases')
  const files = await storage.getKeys()
  const notes = await Promise.all(
    files.map(async (file) => parseReleaseNote(file, String(await storage.getItem(file))))
  )
  return notes.filter((note) => note !== null).sort(compareReleases)
}
