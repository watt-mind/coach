import { useTranslate } from '@tolgee/vue'

/** Shown name of a chat tool. A tool without a text shows its name in words. */
export function useToolName() {
  const { t } = useTranslate('chat')

  const formatToolName = (name: string) => {
    const key = `tool_name_${name}`
    const translated = t.value(key)
    if (translated && translated !== key) return translated
    return name
      .split('_')
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ')
  }

  return { formatToolName }
}
