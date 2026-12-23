import { describe, it, expect } from 'vitest'
import {
  buildAnalysisRequestMetricRules,
  buildMetricPriorityPromptBlock,
  describeMetricStatus,
  parseLoadPreference,
  resolveMetricPriorityContext,
  shouldCondenseHeartRateSection
} from '../../../trigger/utils/workout-metric-priority'

describe('workout metric priority', () => {
  it('parses load preference and preserves order', () => {
    expect(parseLoadPreference('PACE_HR_POWER')).toEqual(['PACE', 'HR', 'POWER'])
  })

  it('defaults to HR > PACE > POWER when preference is missing', () => {
    expect(parseLoadPreference(undefined)).toEqual(['HR', 'PACE', 'POWER'])
  })

  it('marks pace as primary and condenses HR when pace data is available', () => {
    const ctx = resolveMetricPriorityContext('PACE_HR_POWER', {
      lap_splits: [{ lap: 1 }],
      avg_hr: 130
    })

    expect(ctx.primaryMetric).toBe('PACE')
    expect(ctx.primaryMetricAvailable).toBe(true)
    expect(shouldCondenseHeartRateSection(ctx)).toBe(true)

    const promptBlock = buildMetricPriorityPromptBlock(ctx)
    expect(promptBlock).toContain('Preferred Metric Order')
    expect(promptBlock).toContain('Primary Metric for this analysis')
    expect(promptBlock).toContain('Do not make heart-rate zones the primary narrative')
  })

  it('promotes the next usable metric when the primary pace metric is missing', () => {
    // Before CW-397 this kept PACE as primary and merely softened the wording.
    // A metric the session has no data for cannot lead the analysis at all.
    const ctx = resolveMetricPriorityContext('PACE_HR_POWER', {
      avg_hr: 128
    })

    expect(ctx.demotedFrom).toBe('PACE')
    expect(ctx.primaryMetric).toBe('HR')
    expect(ctx.primaryMetricAvailable).toBe(true)
    expect(shouldCondenseHeartRateSection(ctx)).toBe(false)

    const rules = buildAnalysisRequestMetricRules(ctx)
    expect(rules.join(' ')).toContain('preferred primary metric PACE is unusable or absent')

    const block = buildMetricPriorityPromptBlock(ctx)
    expect(block).toContain('**Hard Rule**: Base most conclusions on HR evidence')
    expect(block).not.toContain('Base most conclusions on PACE')
  })

  it('states a fallback instead of a hard rule when no preferred metric is usable', () => {
    const ctx = resolveMetricPriorityContext('PACE_HR_POWER', { rpe: 6 })

    expect(ctx.primaryMetricAvailable).toBe(false)

    const block = buildMetricPriorityPromptBlock(ctx)
    expect(block).not.toContain('**Hard Rule**')
    expect(block).toContain('**Fallback Rule**: No preferred metric (PACE > HR > POWER) is usable')
  })

  it('treats stream-derived power metadata as available power', () => {
    const ctx = resolveMetricPriorityContext('POWER_HR_PACE', {
      power_zone_times: [0, 0, 300, 600, 120]
    })

    expect(ctx.primaryMetric).toBe('POWER')
    expect(ctx.primaryMetricAvailable).toBe(true)
    expect(ctx.availability.hasPower).toBe(true)
  })
})

/**
 * CW-397. The seeded sport-profile default is `HR_PACE_POWER` -- deliberately
 * HR-first, because it works across sports and for athletes with no power meter.
 * The default is not the defect; the defect was the prompt asserting a
 * `**Hard Rule**` on HR while the V2 facts block a few sections away in the same
 * prompt reported `HR Usable: No`. The resolver now reads those facts.
 */
describe('metric priority demotion against the V2 facts (CW-397)', () => {
  const POWER_METER_RIDE = {
    avg_power: 231,
    normalized_power: 248,
    avg_hr: 148,
    max_hr: 176,
    distance_m: 48000,
    duration_s: 5400
  }

  const HR_UNUSABLE_POWER_RIDE_FACTS = {
    hrUsable: false,
    hrArtifactSeverity: 'high' as const,
    powerUsable: true,
    paceUsable: true,
    factsPrimaryMetric: 'power' as const
  }

  it('demotes HR and leads with the facts primary metric on a default-settings power ride', () => {
    const ctx = resolveMetricPriorityContext(
      'HR_PACE_POWER',
      POWER_METER_RIDE,
      HR_UNUSABLE_POWER_RIDE_FACTS
    )

    expect(ctx.priority).toEqual(['HR', 'PACE', 'POWER'])
    expect(ctx.demotedFrom).toBe('HR')
    expect(ctx.primaryMetric).toBe('POWER')
    // Pace is usable but did not win: the facts' own primary metric is what gets
    // promoted, so the two prompt sections name the same metric.
    expect(ctx.resolvedPriority).toEqual(['POWER', 'PACE', 'HR'])
    expect(ctx.usability).toEqual({ hr: false, pace: true, power: true })

    const block = buildMetricPriorityPromptBlock(ctx)
    expect(block).toContain('**Primary Metric for this analysis**: POWER (available)')
    expect(block).toContain('**Hard Rule**: Base most conclusions on POWER evidence')
    expect(block).toContain("**Demoted Metric**: HR is the athlete's preferred primary")
    expect(block).not.toContain('Base most conclusions on HR evidence')

    const rules = buildAnalysisRequestMetricRules(ctx).join(' ')
    expect(rules).toContain('Prioritize metrics in this order: POWER > PACE > HR.')
    expect(rules).toContain('judge execution on POWER')
  })

  it('leaves the HR-first default alone for an athlete with no power meter', () => {
    // The case the seeded default exists to serve. Nothing about it may change.
    const ctx = resolveMetricPriorityContext(
      'HR_PACE_POWER',
      { avg_hr: 148, max_hr: 176, distance_m: 10000, duration_s: 3300 },
      { hrUsable: true, hrArtifactSeverity: 'none', powerUsable: false, paceUsable: true }
    )

    expect(ctx.demotedFrom).toBeNull()
    expect(ctx.primaryMetric).toBe('HR')
    expect(ctx.resolvedPriority).toEqual(['HR', 'PACE', 'POWER'])

    const block = buildMetricPriorityPromptBlock(ctx)
    expect(block).toContain('**Hard Rule**: Base most conclusions on HR evidence')
    expect(block).not.toContain('**Demoted Metric**')
  })

  it('treats a high HR artifact severity as unusable even when hrUsable slipped through', () => {
    const ctx = resolveMetricPriorityContext('HR_PACE_POWER', POWER_METER_RIDE, {
      hrUsable: true,
      hrArtifactSeverity: 'high',
      powerUsable: true,
      paceUsable: false,
      factsPrimaryMetric: 'power'
    })

    expect(ctx.primaryMetric).toBe('POWER')
    expect(ctx.usability.hr).toBe(false)
  })

  it('falls back to the preference order when the facts primary metric is not a single metric', () => {
    const ctx = resolveMetricPriorityContext('HR_PACE_POWER', POWER_METER_RIDE, {
      hrUsable: false,
      powerUsable: true,
      // A ride: the pace telemetry is fine, it simply may not lead (CW-437).
      paceUsable: true,
      paceMayLead: false,
      factsPrimaryMetric: 'mixed'
    })

    // `mixed` names no metric, so preference order decides among the usable ones.
    expect(ctx.primaryMetric).toBe('POWER')
    expect(ctx.resolvedPriority).toEqual(['POWER', 'HR', 'PACE'])
  })

  it("does not call a ride's good pace telemetry unusable", () => {
    // The facts block in the same prompt says `Pace Usable: Yes`. Labelling the
    // metric missing/unusable -- and citing those same facts as the evidence --
    // is the contradiction CW-397 exists to remove, so the demotion reason has to
    // name the real cause: the modality, not the data.
    const ctx = resolveMetricPriorityContext(
      'PACE_HR_POWER',
      { avg_hr: 150, distance_m: 48000, duration_s: 5400, avg_speed_ms: 8.9 },
      { hrUsable: true, powerUsable: false, paceUsable: true, paceMayLead: false }
    )

    expect(ctx.demotedFrom).toBe('PACE')
    expect(ctx.demotionKind).toBe('not_valid_for_modality')
    expect(ctx.primaryMetric).toBe('HR')
    expect(describeMetricStatus(ctx, 'PACE')).toBe('present_but_not_leading')

    const block = buildMetricPriorityPromptBlock(ctx)
    expect(block).toContain(
      '- **Secondary Metric for corroboration**: PACE (present_but_not_leading)'
    )
    expect(block).toContain('is measured reliably here')
    expect(block).toContain('speed is not a valid proxy for cycling effort')
    // The three claims that would contradict the facts block.
    expect(block).not.toContain("this session's telemetry does not support it")
    expect(block).not.toContain('missing_or_not_set')
    expect(block).not.toContain('PACE (missing)')

    const rules = buildAnalysisRequestMetricRules(ctx).join(' ')
    expect(rules).toContain('measured reliably here but may not lead a ride')
    expect(rules).toContain('PACE figures may still be reported')
  })

  it('still says "telemetry does not support it" when the data really is bad', () => {
    // The other demotion kind must keep its original, accurate wording.
    const ctx = resolveMetricPriorityContext('HR_PACE_POWER', POWER_METER_RIDE, {
      hrUsable: false,
      powerUsable: true,
      paceUsable: true,
      paceMayLead: false,
      factsPrimaryMetric: 'power'
    })

    expect(ctx.demotedFrom).toBe('HR')
    expect(ctx.demotionKind).toBe('data_unusable')
    expect(buildMetricPriorityPromptBlock(ctx)).toContain(
      "this session's telemetry does not support it"
    )
  })

  it('never promotes pace on a ride, and says so honestly when nothing may lead', () => {
    // The regression the first cut of CW-397 introduced. Outdoor ride, no power
    // meter, dropout-riddled HR: HR is demoted and PACE is the next metric in the
    // preference order the session has data for. Promoting it would put
    // `**Hard Rule**: Base most conclusions on PACE evidence` on a session whose
    // facts say `analysisMode: mixed` -- the same ride-leads-on-speed defect
    // CW-437 removed. Cycling speed moves with wind, gradient and drafting.
    const ctx = resolveMetricPriorityContext(
      'HR_PACE_POWER',
      { avg_hr: 150, distance_m: 48000, duration_s: 5400, avg_speed_ms: 8.9 },
      {
        hrUsable: false,
        powerUsable: false,
        paceUsable: true,
        paceMayLead: false,
        factsPrimaryMetric: 'mixed'
      }
    )

    expect(ctx.primaryMetricAvailable).toBe(false)

    const block = buildMetricPriorityPromptBlock(ctx)
    expect(block).not.toContain('**Hard Rule**')
    expect(block).toContain('**Fallback Rule**')
    expect(block).not.toContain('Do not make heart-rate zones the primary narrative')

    // ...and the HR section is not condensed away on a ride, which would have
    // stripped the only telemetry left worth discussing.
    expect(shouldCondenseHeartRateSection(ctx)).toBe(false)
  })

  it('condenses the HR section only when a usable PACE actually leads', () => {
    // `shouldCondenseHeartRateSection` keys off the *resolved* primary, so a
    // promoted PACE now condenses HR where it previously would not have. That is
    // correct for a run -- CW-412 pins that behaviour -- and unreachable for a
    // ride, which can never have `paceUsable: true` from the facts adapter.
    const promotedPaceRun = resolveMetricPriorityContext(
      'HR_PACE_POWER',
      { avg_hr: 150, distance_m: 10000, duration_s: 3300, avg_speed_ms: 3.03 },
      {
        hrUsable: false,
        powerUsable: false,
        paceUsable: true,
        paceMayLead: true,
        factsPrimaryMetric: 'pace'
      }
    )

    expect(promotedPaceRun.primaryMetric).toBe('PACE')
    expect(shouldCondenseHeartRateSection(promotedPaceRun)).toBe(true)

    // The demoted metric is HR itself, so the prompt must still say why the HR
    // discussion shrank rather than leaving the model to guess.
    expect(buildMetricPriorityPromptBlock(promotedPaceRun)).toContain('**Demoted Metric**: HR')
  })

  it('never names an unusable metric in a hard rule, for any preference order', () => {
    const preferences = ['HR_PACE_POWER', 'PACE_HR_POWER', 'POWER_HR_PACE', 'HR', 'PACE', 'POWER']
    const factsCases = [
      {
        hrUsable: false,
        powerUsable: true,
        paceUsable: true,
        factsPrimaryMetric: 'power' as const
      },
      { hrUsable: true, powerUsable: false, paceUsable: false, factsPrimaryMetric: 'hr' as const },
      {
        hrUsable: false,
        powerUsable: false,
        paceUsable: true,
        factsPrimaryMetric: 'pace' as const
      },
      {
        hrUsable: false,
        powerUsable: false,
        paceUsable: false,
        factsPrimaryMetric: 'mixed' as const
      }
    ]

    for (const loadPreference of preferences) {
      for (const facts of factsCases) {
        const ctx = resolveMetricPriorityContext(loadPreference, POWER_METER_RIDE, facts)
        const block = buildMetricPriorityPromptBlock(ctx)
        const hardRule = block.split('\n').find((line) => line.includes('**Hard Rule**'))
        if (!hardRule) {
          expect(block).toContain('**Fallback Rule**')
          continue
        }
        expect(hardRule).toContain(ctx.primaryMetric)
        const usable =
          ctx.primaryMetric === 'HR'
            ? ctx.usability.hr
            : ctx.primaryMetric === 'PACE'
              ? ctx.usability.pace
              : ctx.usability.power
        expect(usable).toBe(true)
      }
    }
  })

  it('leaves the no-facts path driven by raw availability alone', () => {
    const ctx = resolveMetricPriorityContext('HR_PACE_POWER', POWER_METER_RIDE)

    expect(ctx.demotedFrom).toBeNull()
    expect(ctx.primaryMetric).toBe('HR')
  })
})

describe('a ride on which nothing may lead (CW-616)', () => {
  const ctx = resolveMetricPriorityContext(
    'PACE_HR_POWER',
    { avg_speed_ms: 8, avg_hr: 140 },
    { hrUsable: false, paceUsable: true, paceMayLead: false }
  )

  it('says pace may not lead instead of calling it unavailable', () => {
    const prompt = [
      buildMetricPriorityPromptBlock(ctx),
      ...buildAnalysisRequestMetricRules(ctx)
    ].join('\n')

    expect(prompt).toContain('may not lead a ride')
    expect(prompt).not.toContain('Primary metric PACE is unavailable')
    expect(prompt).not.toContain('Use PACE as the primary evidence')
    expect(prompt).not.toContain('No preferred metric')
  })
})
