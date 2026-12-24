import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const i18nDir = resolve(__dirname, '../../../app/i18n')
const read = (locale: string, ns: string): Record<string, string> =>
  JSON.parse(readFileSync(join(i18nDir, locale, `${ns}.json`), 'utf8'))

// Areas whose hard-coded English was moved to translation keys.
const AREAS = [
  ['analytics', ''],
  ['coaching', ''],
  ['chat', ''],
  ['quotas', ''],
  ['developer', ''],
  ['fitness', ''],
  ['dashboard', 'recovery_context_'],
  ['dashboard', 'monthly_comparison_'],
  ['dashboard', 'athlete_profile_'],
  ['dashboard', 'glycogen_modal_'],
  ['dashboard', 'hydration_modal_'],
  ['dashboard', 'hydration_card_'],
  ['dashboard', 'nutrition_fueling_'],
  ['dashboard', 'performance_scores_'],
  ['performance', 'pmc_'],
  ['performance', 'ftp_'],
  ['dashboard', 'recommendation_modal_'],
  ['dashboard', 'training_recommendation_'],
  ['dashboard', 'analysis_progress_'],
  ['dashboard', 'activity_card_'],
  ['dashboard', 'wellness_modal_'],
  ['dashboard', 'feed_'],
  ['profile', 'trophy_'],
  ['recommendations', ''],
  ['share', ''],
  ['profile', 'athlete_'],
  ['profile', 'settings_'],
  ['profile', 'goals_'],
  ['profile', 'sports_'],
  ['report', 'config_'],
  ['report', 'priority_'],
  ['activities', 'page_'],
  ['activities', 'metabolic_'],
  ['activities', 'calendar_settings_'],
  ['activities', 'dedup_'],
  ['activities', 'milestone_'],
  ['goals', ''],
  ['events', ''],
  ['plans', ''],
  ['planned-workout', ''],
  ['library', ''],
  ['workout', ''],
  ['workout-tooltips', '']
] as const

describe('translated areas', () => {
  it.each(AREAS)('every locale has the %s keys starting with %s', (ns, prefix) => {
    const keys = Object.keys(read('en', ns)).filter((key) => key.startsWith(prefix))
    expect(keys.length).toBeGreaterThan(0)

    const missing = readdirSync(i18nDir).flatMap((locale) => {
      const messages = read(locale, ns)
      return keys.filter((key) => !messages[key]).map((key) => `${locale}:${key}`)
    })
    expect(missing).toEqual([])
  })
})
