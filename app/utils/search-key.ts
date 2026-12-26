/** Text as searches compare it: a letter typed with a combining accent equals the single one. */
export const searchKey = (text?: string | null) => (text || '').normalize('NFC').toLowerCase()
