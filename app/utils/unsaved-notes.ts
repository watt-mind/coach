/**
 * Notes whose editor was taken away before they were saved, as when the page around it reloads its
 * data. The next editor of the same notes goes on with them. Only filled in the browser.
 */
export const unsavedNotes = new Map<string, string>()
