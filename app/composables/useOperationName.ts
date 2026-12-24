import { useTranslate } from '@tolgee/vue'

export function useOperationName() {
  const { t } = useTranslate('quotas')

  /** Shown name of an AI operation. An operation without a translation gets its id in title case. */
  const operationName = (operation: string) => {
    const key = `operation_${operation}`
    const translated = t.value(key)
    if (translated && translated !== key) return translated
    return operation
      .split('_')
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ')
  }

  return { operationName }
}
