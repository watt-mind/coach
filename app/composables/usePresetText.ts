import { useTranslate } from '@tolgee/vue'
import { chartTypeLabel } from '~/utils/enum-label'
import { presetTextKey } from '~/utils/preset-text'

export function usePresetText() {
  const { t } = useTranslate('analytics')

  const translate = (key: string, english: string) => {
    const translated = t.value(key)
    return translated && translated !== key ? translated : english
  }

  /** Shown text of a preset name, description or overlay label. Other texts are returned as is. */
  const presetText = (english?: string) => {
    if (!english) return english || ''
    const key = presetTextKey(english)
    return key ? translate(key, english) : english
  }

  /** Shown label of a preset category, by its value. */
  const categoryText = (category: { value: string; label: string }) =>
    translate(`preset_category_${category.value}`, category.label)

  /** Shown name of a chart type such as `stackedBar`. */
  const chartTypeText = (type?: string | null) =>
    type ? translate(`chart_type_${type}`, chartTypeLabel(type)) : ''

  return { presetText, categoryText, chartTypeText }
}
