<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const props = defineProps<{ facts?: any; factsV2?: any }>()

  const { t } = useTranslate('workout')
  const { enumLabel } = useEnumLabel()

  const analysisFactsOpen = ref(false)

  const analysisFacts = computed(() => props.facts || null)
  const analysisFactsV2 = computed(() => props.factsV2 || null)
  const analysisFactTooltips = computed<Record<string, string>>(() => ({
    rpe: t.value('detail_fact_tip_rpe'),
    sessionRpeLoad: t.value('detail_fact_tip_sessionRpeLoad'),
    subjectiveObjectiveGap: t.value('detail_fact_tip_subjectiveObjectiveGap'),
    musculoskeletalToll: t.value('detail_fact_tip_musculoskeletalToll'),
    impactProfile: t.value('detail_fact_tip_impactProfile'),
    analysisMode: t.value('detail_fact_tip_analysisMode'),
    hrUsable: t.value('detail_fact_tip_hrUsable'),
    hrZeroRatio: t.value('detail_fact_tip_hrZeroRatio'),
    hrMissingRatio: t.value('detail_fact_tip_hrMissingRatio'),
    hrArtifactFlag: t.value('detail_fact_tip_hrArtifactFlag'),
    powerSourceType: t.value('detail_fact_tip_powerSourceType'),
    powerAbsoluteUsable: t.value('detail_fact_tip_powerAbsoluteUsable'),
    powerRelativeUsable: t.value('detail_fact_tip_powerRelativeUsable'),
    lrBalanceUsable: t.value('detail_fact_tip_lrBalanceUsable'),
    normalHrLagExpected: t.value('detail_fact_tip_normalHrLagExpected'),
    normalHrLagDetected: t.value('detail_fact_tip_normalHrLagDetected'),
    steadyStateSegmentsAvailable: t.value('detail_fact_tip_steadyStateSegmentsAvailable'),
    warmupExcludedMinutes: t.value('detail_fact_tip_warmupExcludedMinutes'),
    decouplingValid: t.value('detail_fact_tip_decouplingValid'),
    decouplingEffective: t.value('detail_fact_tip_decouplingEffective'),
    decouplingDirection: t.value('detail_fact_tip_decouplingDirection'),
    decouplingConfidence: t.value('detail_fact_tip_decouplingConfidence'),
    sourceSemantics: t.value('detail_fact_tip_sourceSemantics'),
    inversionSuspected: t.value('detail_fact_tip_inversionSuspected'),
    correctedLeftPct: t.value('detail_fact_tip_correctedLeftPct'),
    correctedRightPct: t.value('detail_fact_tip_correctedRightPct'),
    interpretationMode: t.value('detail_fact_tip_interpretationMode'),
    detected: t.value('detail_fact_tip_ergDetected'),
    confidence: t.value('detail_fact_tip_confidence'),
    source: t.value('detail_fact_tip_source'),
    powerControlMode: t.value('detail_fact_tip_powerControlMode'),
    primaryArchetype: t.value('detail_fact_tip_primaryArchetype'),
    executionEnvironment: t.value('detail_fact_tip_executionEnvironment'),
    primaryMetric: t.value('detail_fact_tip_primaryMetric'),
    sessionSteadiness: t.value('detail_fact_tip_sessionSteadiness'),
    hrArtifactSeverity: t.value('detail_fact_tip_hrArtifactSeverity'),
    paceUsable: t.value('detail_fact_tip_paceUsable'),
    gpsConfidence: t.value('detail_fact_tip_gpsConfidence'),
    planLinked: t.value('detail_fact_tip_planLinked'),
    adherenceAssessable: t.value('detail_fact_tip_adherenceAssessable'),
    completionPct: t.value('detail_fact_tip_completionPct'),
    durationVsPlanPct: t.value('detail_fact_tip_durationVsPlanPct'),
    workIntervalHitRate: t.value('detail_fact_tip_workIntervalHitRate'),
    recoveryHitRate: t.value('detail_fact_tip_recoveryHitRate'),
    targetOvershootPct: t.value('detail_fact_tip_targetOvershootPct'),
    targetUndershootPct: t.value('detail_fact_tip_targetUndershootPct'),
    structureMatched: t.value('detail_fact_tip_structureMatched'),
    executionClassification: t.value('detail_fact_tip_executionClassification'),
    decouplingInterpretable: t.value('detail_fact_tip_decouplingInterpretable'),
    lateSessionFadePct: t.value('detail_fact_tip_lateSessionFadePct'),
    firstVsLastIntervalDeltaPct: t.value('detail_fact_tip_firstVsLastIntervalDeltaPct'),
    recoveryTrendScore: t.value('detail_fact_tip_recoveryTrendScore'),
    executionStabilityScore: t.value('detail_fact_tip_executionStabilityScore'),
    repeatabilityScore: t.value('detail_fact_tip_repeatabilityScore'),
    dominantPowerZone: t.value('detail_fact_tip_dominantPowerZone'),
    dominantHrZone: t.value('detail_fact_tip_dominantHrZone'),
    timeAboveThresholdPct: t.value('detail_fact_tip_timeAboveThresholdPct'),
    cadenceDriftPct: t.value('detail_fact_tip_cadenceDriftPct'),
    cadenceStabilityScore: t.value('detail_fact_tip_cadenceStabilityScore'),
    torqueProfile: t.value('detail_fact_tip_torqueProfile'),
    pacingDriftPct: t.value('detail_fact_tip_pacingDriftPct'),
    overallConfidence: t.value('detail_fact_tip_overallConfidence')
  }))

  const analysisFactsGroups = computed(() => {
    if (analysisFactsV2.value) {
      return [
        {
          key: 'guardrails',
          label: t.value('detail_fact_group_guardrails'),
          entries: [
            {
              key: 'analysisMode',
              label: t.value('detail_fact_analysis_mode'),
              value: analysisFactsV2.value.guardrails.analysisMode
            },
            {
              key: 'primaryArchetype',
              label: t.value('detail_fact_primary_archetype'),
              value: analysisFactsV2.value.guardrails.archetype.primaryArchetype
            },
            {
              key: 'executionEnvironment',
              label: t.value('detail_fact_execution_env'),
              value: analysisFactsV2.value.guardrails.archetype.executionEnvironment
            },
            {
              key: 'primaryMetric',
              label: t.value('detail_fact_primary_metric'),
              value: analysisFactsV2.value.guardrails.archetype.primaryMetric
            },
            {
              key: 'sessionSteadiness',
              label: t.value('detail_fact_steadiness'),
              value: analysisFactsV2.value.guardrails.archetype.sessionSteadiness
            },
            {
              key: 'hrUsable',
              label: t.value('detail_fact_hr_usable'),
              value: analysisFactsV2.value.guardrails.telemetry.hrUsable
            },
            {
              key: 'hrArtifactSeverity',
              label: t.value('detail_fact_hr_artifact_severity'),
              value: analysisFactsV2.value.guardrails.telemetry.hrArtifactSeverity
            },
            {
              key: 'powerSourceType',
              label: t.value('detail_fact_power_source_type'),
              value: analysisFactsV2.value.guardrails.telemetry.powerSourceType
            },
            {
              key: 'paceUsable',
              label: t.value('detail_fact_pace_usable'),
              value: analysisFactsV2.value.guardrails.telemetry.paceUsable
            },
            {
              key: 'gpsConfidence',
              label: t.value('detail_fact_gps_confidence'),
              value: analysisFactsV2.value.guardrails.telemetry.gpsConfidence
            },
            {
              key: 'lrBalanceUsable',
              label: t.value('detail_fact_lr_usable'),
              value: analysisFactsV2.value.guardrails.telemetry.lrBalanceUsable
            },
            {
              key: 'detected',
              label: t.value('detail_fact_erg_detected'),
              value: analysisFactsV2.value.guardrails.erg.detected
            },
            {
              key: 'powerControlMode',
              label: t.value('detail_fact_power_control'),
              value: analysisFactsV2.value.guardrails.erg.powerControlMode
            }
          ]
        },
        {
          key: 'adherence',
          label: t.value('detail_fact_group_adherence'),
          entries: [
            {
              key: 'planLinked',
              label: t.value('detail_fact_plan_linked'),
              value: analysisFactsV2.value.adherence.planLinked
            },
            {
              key: 'adherenceAssessable',
              label: t.value('detail_fact_adherence_assessable'),
              value: analysisFactsV2.value.adherence.adherenceAssessable
            },
            {
              key: 'completionPct',
              label: t.value('detail_fact_completion'),
              value: analysisFactsV2.value.adherence.completionPct
            },
            {
              key: 'durationVsPlanPct',
              label: t.value('detail_fact_duration_vs_plan'),
              value: analysisFactsV2.value.adherence.durationVsPlanPct
            },
            {
              key: 'workIntervalHitRate',
              label: t.value('detail_fact_work_hit_rate'),
              value: analysisFactsV2.value.adherence.workIntervalHitRate
            },
            {
              key: 'recoveryHitRate',
              label: t.value('detail_fact_recovery_hit_rate'),
              value: analysisFactsV2.value.adherence.recoveryHitRate
            },
            {
              key: 'targetOvershootPct',
              label: t.value('detail_fact_overshoot'),
              value: analysisFactsV2.value.adherence.targetOvershootPct
            },
            {
              key: 'targetUndershootPct',
              label: t.value('detail_fact_undershoot'),
              value: analysisFactsV2.value.adherence.targetUndershootPct
            },
            {
              key: 'structureMatched',
              label: t.value('detail_fact_structure_matched'),
              value: analysisFactsV2.value.adherence.structureMatched
            },
            {
              key: 'executionClassification',
              label: t.value('detail_fact_execution_class'),
              value: analysisFactsV2.value.adherence.executionClassification
            }
          ]
        },
        {
          key: 'performanceSignals',
          label: t.value('detail_fact_group_signals'),
          entries: [
            {
              key: 'decouplingInterpretable',
              label: t.value('detail_fact_decoupling_interpretable'),
              value: analysisFactsV2.value.performanceSignals.decoupling.interpretable
            },
            {
              key: 'decouplingEffective',
              label: t.value('detail_fact_decoupling_effective'),
              value: analysisFactsV2.value.performanceSignals.decoupling.effective
            },
            {
              key: 'decouplingDirection',
              label: t.value('detail_fact_decoupling_direction'),
              value: analysisFactsV2.value.performanceSignals.decoupling.direction
            },
            {
              key: 'lateSessionFadePct',
              label: t.value('detail_fact_late_fade'),
              value: analysisFactsV2.value.performanceSignals.durability.lateSessionFadePct
            },
            {
              key: 'firstVsLastIntervalDeltaPct',
              label: t.value('detail_fact_first_last_delta'),
              value: analysisFactsV2.value.performanceSignals.durability.firstVsLastIntervalDeltaPct
            },
            {
              key: 'recoveryTrendScore',
              label: t.value('detail_fact_recovery_trend'),
              value: analysisFactsV2.value.performanceSignals.durability.recoveryTrendScore
            },
            {
              key: 'executionStabilityScore',
              label: t.value('detail_fact_execution_stability'),
              value: analysisFactsV2.value.performanceSignals.durability.executionStabilityScore
            },
            {
              key: 'repeatabilityScore',
              label: t.value('detail_fact_repeatability'),
              value: analysisFactsV2.value.performanceSignals.durability.repeatabilityScore
            },
            {
              key: 'dominantPowerZone',
              label: t.value('detail_fact_dominant_power_zone'),
              value: analysisFactsV2.value.performanceSignals.zones.dominantPowerZone
            },
            {
              key: 'dominantHrZone',
              label: t.value('detail_fact_dominant_hr_zone'),
              value: analysisFactsV2.value.performanceSignals.zones.dominantHrZone
            },
            {
              key: 'timeAboveThresholdPct',
              label: t.value('detail_fact_time_above_threshold'),
              value: analysisFactsV2.value.performanceSignals.zones.timeAboveThresholdPct
            },
            {
              key: 'cadenceDriftPct',
              label: t.value('detail_fact_cadence_drift'),
              value: analysisFactsV2.value.performanceSignals.sportSpecific.cadenceDriftPct
            },
            {
              key: 'cadenceStabilityScore',
              label: t.value('detail_fact_cadence_stability'),
              value: analysisFactsV2.value.performanceSignals.sportSpecific.cadenceStabilityScore
            },
            {
              key: 'torqueProfile',
              label: t.value('detail_fact_torque_profile'),
              value: analysisFactsV2.value.performanceSignals.sportSpecific.torqueProfile
            },
            {
              key: 'pacingDriftPct',
              label: t.value('detail_fact_pacing_drift'),
              value: analysisFactsV2.value.performanceSignals.sportSpecific.pacingDriftPct
            }
          ]
        },
        {
          key: 'confidence',
          label: t.value('detail_fact_group_confidence'),
          entries: [
            {
              key: 'overallConfidence',
              label: t.value('detail_fact_overall_confidence'),
              value: analysisFactsV2.value.confidence.overall
            }
          ]
        }
      ]
    }

    if (!analysisFacts.value) return []

    return [
      {
        key: 'subjective',
        label: t.value('detail_fact_group_subjective'),
        entries: [
          {
            key: 'rpe',
            label: 'RPE',
            value: analysisFacts.value.subjective.rpe
          },
          {
            key: 'sessionRpeLoad',
            label: t.value('detail_fact_session_rpe_load'),
            value: analysisFacts.value.subjective.sessionRpeLoad
          },
          {
            key: 'subjectiveObjectiveGap',
            label: t.value('detail_fact_subjective_gap'),
            value: analysisFacts.value.subjective.subjectiveObjectiveGap
          },
          {
            key: 'musculoskeletalToll',
            label: t.value('detail_fact_musculoskeletal'),
            value: analysisFacts.value.subjective.musculoskeletalToll
          },
          {
            key: 'impactProfile',
            label: t.value('detail_fact_impact_profile'),
            value: analysisFacts.value.subjective.impactProfile
          }
        ]
      },
      {
        key: 'telemetry',
        label: t.value('detail_fact_group_telemetry'),
        entries: [
          {
            key: 'analysisMode',
            label: t.value('detail_fact_analysis_mode'),
            value: analysisFacts.value.telemetry.analysisMode
          },
          {
            key: 'hrUsable',
            label: t.value('detail_fact_hr_usable'),
            value: analysisFacts.value.telemetry.hrUsable
          },
          {
            key: 'hrZeroRatio',
            label: t.value('detail_fact_hr_zero_ratio'),
            value: analysisFacts.value.telemetry.hrZeroRatio
          },
          {
            key: 'hrMissingRatio',
            label: t.value('detail_fact_hr_missing_ratio'),
            value: analysisFacts.value.telemetry.hrMissingRatio
          },
          {
            key: 'hrArtifactFlag',
            label: t.value('detail_fact_hr_artifact_flag'),
            value: analysisFacts.value.telemetry.hrArtifactFlag
          },
          {
            key: 'powerSourceType',
            label: t.value('detail_fact_power_source_type'),
            value: analysisFacts.value.telemetry.powerSourceType
          },
          {
            key: 'powerAbsoluteUsable',
            label: t.value('detail_fact_power_absolute'),
            value: analysisFacts.value.telemetry.powerAbsoluteUsable
          },
          {
            key: 'powerRelativeUsable',
            label: t.value('detail_fact_power_relative'),
            value: analysisFacts.value.telemetry.powerRelativeUsable
          },
          {
            key: 'lrBalanceUsable',
            label: t.value('detail_fact_lr_usable'),
            value: analysisFacts.value.telemetry.lrBalanceUsable
          }
        ]
      },
      {
        key: 'physiology',
        label: t.value('detail_fact_group_physiology'),
        entries: [
          {
            key: 'normalHrLagExpected',
            label: t.value('detail_fact_hr_lag_expected'),
            value: analysisFacts.value.physiology.normalHrLagExpected
          },
          {
            key: 'normalHrLagDetected',
            label: t.value('detail_fact_hr_lag_detected'),
            value: analysisFacts.value.physiology.normalHrLagDetected
          },
          {
            key: 'steadyStateSegmentsAvailable',
            label: t.value('detail_fact_steady_segments'),
            value: analysisFacts.value.physiology.steadyStateSegmentsAvailable
          },
          {
            key: 'warmupExcludedMinutes',
            label: t.value('detail_fact_warmup_excluded'),
            value: analysisFacts.value.physiology.warmupExcludedMinutes
          },
          {
            key: 'decouplingValid',
            label: t.value('detail_fact_decoupling_valid'),
            value: analysisFacts.value.physiology.decouplingValid
          },
          {
            key: 'decouplingEffective',
            label: t.value('detail_fact_decoupling_effective'),
            value: analysisFacts.value.physiology.decouplingEffective
          },
          {
            key: 'decouplingDirection',
            label: t.value('detail_fact_decoupling_direction'),
            value: analysisFacts.value.physiology.decouplingDirection
          },
          {
            key: 'decouplingConfidence',
            label: t.value('detail_fact_decoupling_confidence'),
            value: analysisFacts.value.physiology.decouplingConfidence
          }
        ]
      },
      {
        key: 'lrBalance',
        label: t.value('detail_fact_group_lr'),
        entries: [
          {
            key: 'sourceSemantics',
            label: t.value('detail_fact_source_semantics'),
            value: analysisFacts.value.lrBalance.sourceSemantics
          },
          {
            key: 'inversionSuspected',
            label: t.value('detail_fact_inversion_suspected'),
            value: analysisFacts.value.lrBalance.inversionSuspected
          },
          {
            key: 'correctedLeftPct',
            label: t.value('detail_fact_corrected_left'),
            value: analysisFacts.value.lrBalance.correctedLeftPct
          },
          {
            key: 'correctedRightPct',
            label: t.value('detail_fact_corrected_right'),
            value: analysisFacts.value.lrBalance.correctedRightPct
          },
          {
            key: 'interpretationMode',
            label: t.value('detail_fact_interpretation_mode'),
            value: analysisFacts.value.lrBalance.interpretationMode
          }
        ]
      },
      {
        key: 'erg',
        label: 'ERG',
        entries: [
          {
            key: 'detected',
            label: t.value('detail_fact_group_detected'),
            value: analysisFacts.value.erg.detected
          },
          {
            key: 'confidence',
            label: t.value('detail_fact_group_confidence'),
            value: analysisFacts.value.erg.confidence
          },
          {
            key: 'source',
            label: t.value('detail_fact_source'),
            value: analysisFacts.value.erg.source
          },
          {
            key: 'powerControlMode',
            label: t.value('detail_fact_power_control'),
            value: analysisFacts.value.erg.powerControlMode
          }
        ]
      },
      {
        key: 'debugMeta',
        label: t.value('detail_fact_group_debug'),
        entries: []
      }
    ]
  })

  /** What the server could not work out is left out. */
  const visibleGroups = computed(() =>
    analysisFactsGroups.value
      .map((group) => ({
        ...group,
        entries: group.entries.filter(
          ({ value }) =>
            value !== null && value !== undefined && value !== '' && value !== 'unknown'
        )
      }))
      .filter((group) => group.entries.length)
  )

  function formatFactValue(value: unknown, key: string) {
    if (typeof value === 'boolean') return value ? t.value('trainer_yes') : t.value('trainer_no')
    if (typeof value === 'number') {
      if (key.endsWith('Ratio')) return `${Number((value * 100).toFixed(1))}%`
      const number = Number.isInteger(value) ? String(value) : value.toFixed(1)
      return key.endsWith('Pct') ? `${number}%` : number
    }
    return enumLabel(String(value))
  }
</script>

<template>
  <div v-if="visibleGroups.length" class="border-t border-default pt-5">
    <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div>
        <h3 class="text-base font-semibold text-highlighted">{{ t('detail_facts_title') }}</h3>
        <p class="text-sm text-muted">{{ t('detail_facts_subtitle') }}</p>
      </div>
      <UButton
        color="neutral"
        variant="ghost"
        size="sm"
        :trailing-icon="analysisFactsOpen ? 'i-ph-caret-up-bold' : 'i-ph-caret-down-bold'"
        :aria-expanded="analysisFactsOpen"
        :label="analysisFactsOpen ? t('detail_hide_facts') : t('detail_show_facts')"
        @click="analysisFactsOpen = !analysisFactsOpen"
      />
    </div>

    <div v-if="analysisFactsOpen" class="mt-4 grid grid-cols-1 gap-x-8 gap-y-6 lg:grid-cols-2">
      <section v-for="group in visibleGroups" :key="group.key">
        <h4 class="text-sm font-semibold text-highlighted">{{ group.label }}</h4>
        <dl class="mt-1 divide-y divide-default">
          <div
            v-for="entry in group.entries"
            :key="entry.key"
            class="flex items-start justify-between gap-4 py-2 text-sm"
          >
            <dt>
              <UTooltip
                :text="analysisFactTooltips[entry.key] || entry.label"
                :ui="{ content: 'w-[280px] h-auto whitespace-normal' }"
                arrow
              >
                <span
                  tabindex="0"
                  class="cursor-help border-b border-dashed border-accented text-muted"
                >
                  {{ entry.label }}
                </span>
              </UTooltip>
              <span class="sr-only">{{ analysisFactTooltips[entry.key] }}</span>
            </dt>
            <dd class="text-right font-medium tabular-nums text-highlighted">
              {{ formatFactValue(entry.value, entry.key) }}
            </dd>
          </div>
        </dl>
      </section>
    </div>
  </div>
</template>
