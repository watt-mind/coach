/** What a save of notes stored, and the content of the editor it came from. */
export type SavedNotes = {
  html: string
  content: string | null
  updatedAt?: Date | null
}

type UnsavedNotes = {
  html: string
  /** The content before the first change. */
  openedHtml: string
  /** A save that still ran when the editor went away; null when it fails. */
  saving?: Promise<SavedNotes | null>
}

/**
 * Notes whose editor was taken away before they were saved, as when the page around it reloads its
 * data. The next editor of the same notes goes on with them. Only filled in the browser.
 */
export const unsavedNotes = new Map<string, UnsavedNotes>()

/** The notes of a nutrition day have the same address for everyone, so the athlete is part of it. */
export const unsavedNotesKey = (userId: string | undefined, apiEndpoint: string) =>
  `${userId ?? ''}:${apiEndpoint}`
