// @vitest-environment nuxt

import { computed } from 'vue'
import { Tolgee } from '@tolgee/web'
import { FormatIcu } from '@tolgee/format-icu'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAdminStatsI18n } from '../../../../app/composables/useAdminStatsI18n'
import { useCoachingI18n } from '../../../../app/composables/useCoachingI18n'
import { useReportI18n } from '../../../../app/composables/useReportI18n'
import enAdminStats from '../../../../app/i18n/en/admin-stats.json'
import enCoaching from '../../../../app/i18n/en/coaching.json'
import enReport from '../../../../app/i18n/en/report.json'

// Mock only Vue injection; every lookup uses the installed Tolgee + FormatIcu.
const bridge = vi.hoisted(() => ({ tolgee: undefined as any }))
vi.mock('@tolgee/vue', () => ({
  useTranslate: (ns: string) => ({
    t: computed(
      () => (key: string, first?: unknown, options?: object) =>
        typeof first === 'string'
          ? bridge.tolgee.t(key, first, { ...options, ns })
          : bridge.tolgee.t(key, { ...(first as object), ns })
    )
  })
}))

describe('parameterised translations (CW-916)', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    bridge.tolgee = Tolgee()
      .use(FormatIcu())
      .init({
        language: 'en',
        ns: ['report', 'coaching', 'admin-stats'],
        staticData: {
          'en:report': enReport,
          'en:coaching': enCoaching,
          'en:admin-stats': enAdminStats
        }
      })
    await bridge.tolgee.run()
  })

  it.each([
    [useReportI18n, 'workouts_analyzed', { count: 7 }, 'Workouts analyzed (7)'],
    [useReportI18n, 'confidence', { value: 80 }, 'Confidence: 80%'],
    [useCoachingI18n, 'athletes_pending_count', { count: 3 }, '3 pending'],
    [useCoachingI18n, 'group_athlete_count', { count: 2 }, '2 athletes'],
    [useAdminStatsI18n, 'chart_users_tooltip', { date: 'May 1', count: 4 }, 'May 1: 4 users']
  ])('%o renders %s with its values', (composable, key, params, expected) => {
    expect(composable().tr(key, 'Caller fallback', params)).toBe(expected)
  })

  it.each([useReportI18n, useCoachingI18n, useAdminStatsI18n])(
    '%o interpolates the fallback for a missing key',
    (composable) => {
      expect(
        composable().tr('absent', '{count} things for {name}', { count: 2, name: 'Ada' })
      ).toBe('2 things for Ada')
    }
  )
})
