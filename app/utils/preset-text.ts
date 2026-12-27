import { ANALYTICS_PRESET_CATEGORIES, ANALYTICS_SYSTEM_PRESETS } from './analytics-presets'
import { WORKOUT_COMPARISON_PRESETS } from './workout-comparison-presets'
import { WORKOUT_EXPLORER_PRESETS } from './workout-explorer-presets'

/**
 * Translation keys for the built-in chart presets, looked up by the English text.
 * Presets and saved widgets keep their English values; only what is shown is translated.
 */
export const PRESET_TEXT_KEYS = new Map<string, string>()

const presets = [
  ...ANALYTICS_SYSTEM_PRESETS,
  ...WORKOUT_COMPARISON_PRESETS,
  ...WORKOUT_EXPLORER_PRESETS
]
for (const preset of presets) {
  PRESET_TEXT_KEYS.set(preset.name, `preset_${preset.id}_name`)
  PRESET_TEXT_KEYS.set(preset.description, `preset_${preset.id}_desc`)
  // Some presets share one explanation; the first one carries its translation.
  if (preset.insightCopy && !PRESET_TEXT_KEYS.has(preset.insightCopy)) {
    PRESET_TEXT_KEYS.set(preset.insightCopy, `preset_${preset.id}_why`)
  }
}
for (const preset of ANALYTICS_SYSTEM_PRESETS) {
  for (const overlay of preset.availableOverlays || []) {
    PRESET_TEXT_KEYS.set(overlay.label, `preset_${overlay.id}_name`)
    if (overlay.description) {
      PRESET_TEXT_KEYS.set(overlay.description, `preset_${overlay.id}_desc`)
    }
  }
}
for (const category of ANALYTICS_PRESET_CATEGORIES) {
  PRESET_TEXT_KEYS.set(category.label, `preset_category_${category.value}`)
}
for (const source of ['metrics', 'streams', 'splits', 'summary', 'zones', 'intervals']) {
  PRESET_TEXT_KEYS.set(`Workout ${source}`, `preset_source_${source}`)
}

const KEYS_IGNORING_CASE = new Map(
  [...PRESET_TEXT_KEYS].map(([english, key]) => [english.toLowerCase(), key])
)

// Saved widgets can still have an earlier wording.
KEYS_IGNORING_CASE.set(
  '2d density map of force vs. velocity.',
  'preset_quadrant-analysis-density_desc'
)

/** Widgets saved earlier kept the preset's name in title case, so case does not count. */
export const presetTextKey = (english: string) =>
  PRESET_TEXT_KEYS.get(english) ?? KEYS_IGNORING_CASE.get(english.toLowerCase())
