import { useTolgee } from '@tolgee/vue'

/** Hours and minutes the way the language on screen writes them, kept on one line. */
export function useSleepTime() {
  const tolgee = useTolgee(['language'])
  return (minutes: number) => {
    const h = Math.floor(minutes / 60)
    const m = String(minutes % 60).padStart(2, '0')
    const formats: Record<string, string> = {
      de: `${h} h ${m} min`,
      es: `${h} h ${m} min`,
      fr: `${h} h ${m}`,
      hu: `${h} ó ${m} p`,
      it: `${h} h ${m} min`,
      ja: `${h}時間${m}分`,
      nl: `${h} u ${m}`,
      ru: `${h} ч ${m} мин`,
      zh: `${h}小时${m}分`
    }
    return (formats[tolgee.value.getLanguage() ?? 'en'] ?? `${h}h ${m}m`).replaceAll(' ', '\u00a0')
  }
}
