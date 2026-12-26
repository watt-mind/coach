/** The languages the AI coach can write in: the English name is stored, the code gives the label. */
const AI_LANGUAGES: Record<string, string> = {
  Bulgarian: 'bg',
  Chinese: 'zh',
  Croatian: 'hr',
  Czech: 'cs',
  Danish: 'da',
  Dutch: 'nl',
  English: 'en',
  Estonian: 'et',
  Finnish: 'fi',
  French: 'fr',
  German: 'de',
  Greek: 'el',
  Hungarian: 'hu',
  Italian: 'it',
  Japanese: 'ja',
  Korean: 'ko',
  Latvian: 'lv',
  Lithuanian: 'lt',
  Norwegian: 'no',
  Polish: 'pl',
  Portuguese: 'pt',
  Romanian: 'ro',
  Russian: 'ru',
  Slovak: 'sk',
  Slovenian: 'sl',
  Spanish: 'es',
  Swedish: 'sv',
  Turkish: 'tr'
}

/** Choices named in the reader's language. A stored one that is not in the list stays selectable. */
export function aiLanguageItems(locale: string, current?: string | null) {
  const names = new Intl.DisplayNames([locale], { type: 'language', fallback: 'none' })
  const items = Object.entries(AI_LANGUAGES).map(([value, code]) => {
    const name = names.of(code) || value
    return { value, label: name.charAt(0).toLocaleUpperCase(locale) + name.slice(1) }
  })
  if (current && !AI_LANGUAGES[current]) items.push({ value: current, label: current })
  return items.sort((a, b) => a.label.localeCompare(b.label, locale))
}
