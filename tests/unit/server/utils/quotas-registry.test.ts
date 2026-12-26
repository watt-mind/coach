import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  mapOperationToQuota,
  QUOTA_FEATURE_BY_OPERATION,
  QUOTA_REGISTRY,
  quotaUsageOperations
} from '../../../../server/utils/quotas/registry'

describe('FREE tier quota registry', () => {
  it('restores activity recommendation, check-in, and workout analysis limits', () => {
    const free = QUOTA_REGISTRY.FREE

    expect(free.activity_recommendation?.limit).toBe(2)
    expect(free.daily_checkin?.limit).toBe(1)
    expect(free.workout_analysis?.limit).toBe(6)
  })
})

describe('usage that counts towards an allowance (CW-1242)', () => {
  it.each([
    ['chat_transcription', 'chat_transcription'],
    ['chat_tts', 'chat_tts_preview'],
    ['generate_recommendations', 'generate_recommendations'],
    ['nutrition_log', 'LOG_NUTRITION_AI'],
    ['generate_structured_workout', 'adjust_structured_workout'],
    ['score_explanations', 'workout_score_explanation_batch'],
    ['trend_explanation', 'nutrition_trends_explanation'],
    ['automatic_workout_analysis', 'automatic_workout_analysis'],
    ['analyze_plan_adherence', 'analyze_plan_adherence']
  ])('%s counts %s', (allowance, logged) => {
    expect(quotaUsageOperations(allowance)).toContain(logged)
  })

  it('reads the usage of the canonical allowance for an alias', () => {
    expect(quotaUsageOperations('chat_ws')).toEqual(['chat'])
    expect(quotaUsageOperations('adjust_structured_workout')).toEqual(
      quotaUsageOperations('generate_structured_workout')
    )
  })

  it('takes one unit per action: supporting calls are not counted', () => {
    expect(quotaUsageOperations('chat')).toEqual(['chat'])
    expect(quotaUsageOperations('generate_structured_workout')).not.toContain(
      'generate_ad_hoc_workout'
    )
    expect(quotaUsageOperations('unified_report_generation')).not.toContain(
      'generate_recommendations'
    )
  })

  it('leaves plan checks and weekly reports out of the paid analysis allowances', () => {
    expect(quotaUsageOperations('workout_analysis')).toEqual(['workout_analysis'])
    expect(quotaUsageOperations('unified_report_generation')).toEqual(['unified_report_generation'])
  })

  it('counts no logged operation towards two allowances', () => {
    const logged = Object.keys(QUOTA_REGISTRY.FREE).flatMap(quotaUsageOperations)
    expect(new Set(logged).size).toBe(logged.length)
  })
})

describe('registry entries', () => {
  const operations = Object.keys(QUOTA_REGISTRY.FREE)

  it('exist on every tier, with a limit that grows', () => {
    for (const operation of operations as (keyof typeof QUOTA_REGISTRY.FREE)[]) {
      const [free, supporter, pro] = (['FREE', 'SUPPORTER', 'PRO'] as const).map(
        (tier) => QUOTA_REGISTRY[tier][operation]!.limit
      )
      expect(mapOperationToQuota(operation)).toBe(operation)
      expect(free).toBeLessThan(supporter!)
      expect(supporter).toBeLessThan(pro!)
    }
  })

  it.each(['chat_transcription', 'chat_tts', 'generate_recommendations', 'nutrition_log'] as const)(
    '%s is measured and blocks nobody',
    (operation) => {
      for (const tier of ['FREE', 'SUPPORTER', 'PRO'] as const) {
        expect(QUOTA_REGISTRY[tier][operation]?.enforcement).toBe('MEASURE')
      }
    }
  )

  it('have a name in every language', () => {
    const i18nDir = resolve(__dirname, '../../../../app/i18n')
    for (const locale of readdirSync(i18nDir)) {
      const texts = JSON.parse(readFileSync(resolve(i18nDir, locale, 'quotas.json'), 'utf8'))
      for (const operation of operations) {
        expect(texts[`operation_${operation}`], `${locale} ${operation}`).toBeTruthy()
      }
    }
  })

  it('share no client feature code', () => {
    const codes = Object.values(QUOTA_FEATURE_BY_OPERATION)
    expect(new Set(codes).size).toBe(codes.length)
  })
})
