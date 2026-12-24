<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const props = defineProps<{ facts?: any; factsV2?: any }>()

  const { t } = useTranslate('workout')

  const analysisFactsOpen = ref(false)

  const analysisFacts = computed(() => props.facts || null)
  const analysisFactsV2 = computed(() => props.factsV2 || null)
  const analysisFactsVersionLabel = computed(() => (analysisFactsV2.value ? 'v2' : 'v1'))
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
    correctionReason: t.value('detail_fact_tip_correctionReason'),
    detected: t.value('detail_fact_tip_ergDetected'),
    confidence: t.value('detail_fact_tip_confidence'),
    source: t.value('detail_fact_tip_source'),
    powerControlMode: t.value('detail_fact_tip_powerControlMode'),
    reasons: t.value('detail_fact_tip_reasons'),
    computedFrom: t.value('detail_fact_tip_computedFrom'),
    unavailableInputs: t.value('detail_fact_tip_unavailableInputs'),
    disabledInterpretations: t.value('detail_fact_tip_disabledInterpretations'),
    primaryArchetype: t.value('detail_fact_tip_primaryArchetype'),
    executionEnvironment: t.value('detail_fact_tip_executionEnvironment'),
    primaryMetric: t.value('detail_fact_tip_primaryMetric'),
    sessionSteadiness: t.value('detail_fact_tip_sessionSteadiness'),
    hrArtifactSeverity: t.value('detail_fact_tip_hrArtifactSeverity'),
    paceUsable: t.value('detail_fact_tip_paceUsable'),
    gpsConfidence: t.value('detail_fact_tip_gpsConfidence'),
    suppressions: t.value('detail_fact_tip_suppressions'),
    planLinked: t.value('detail_fact_tip_planLinked'),
    adherenceAssessable: t.value('detail_fact_tip_adherenceAssessable'),
    adherenceReason: t.value('detail_fact_tip_adherenceReason'),
    completionPct: t.value('detail_fact_tip_completionPct'),
    durationVsPlanPct: t.value('detail_fact_tip_durationVsPlanPct'),
    workIntervalHitRate: t.value('detail_fact_tip_workIntervalHitRate'),
    recoveryHitRate: t.value('detail_fact_tip_recoveryHitRate'),
    targetOvershootPct: t.value('detail_fact_tip_targetOvershootPct'),
    targetUndershootPct: t.value('detail_fact_tip_targetUndershootPct'),
    structureMatched: t.value('detail_fact_tip_structureMatched'),
    executionClassification: t.value('detail_fact_tip_executionClassification'),
    decouplingInterpretable: t.value('detail_fact_tip_decouplingInterpretable'),
    decouplingReason: t.value('detail_fact_tip_decouplingReason'),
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
    suppressedMetrics: t.value('detail_fact_tip_suppressedMetrics'),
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
              path: 'guardrails.analysisMode',
              label: t.value('detail_fact_analysis_mode'),
              value: analysisFactsV2.value.guardrails.analysisMode
            },
            {
              key: 'primaryArchetype',
              path: 'guardrails.archetype.primaryArchetype',
              label: t.value('detail_fact_primary_archetype'),
              value: analysisFactsV2.value.guardrails.archetype.primaryArchetype
            },
            {
              key: 'executionEnvironment',
              path: 'guardrails.archetype.executionEnvironment',
              label: t.value('detail_fact_execution_env'),
              value: analysisFactsV2.value.guardrails.archetype.executionEnvironment
            },
            {
              key: 'primaryMetric',
              path: 'guardrails.archetype.primaryMetric',
              label: t.value('detail_fact_primary_metric'),
              value: analysisFactsV2.value.guardrails.archetype.primaryMetric
            },
            {
              key: 'sessionSteadiness',
              path: 'guardrails.archetype.sessionSteadiness',
              label: t.value('detail_fact_steadiness'),
              value: analysisFactsV2.value.guardrails.archetype.sessionSteadiness
            },
            {
              key: 'hrUsable',
              path: 'guardrails.telemetry.hrUsable',
              label: t.value('detail_fact_hr_usable'),
              value: analysisFactsV2.value.guardrails.telemetry.hrUsable
            },
            {
              key: 'hrArtifactSeverity',
              path: 'guardrails.telemetry.hrArtifactSeverity',
              label: t.value('detail_fact_hr_artifact_severity'),
              value: analysisFactsV2.value.guardrails.telemetry.hrArtifactSeverity
            },
            {
              key: 'powerSourceType',
              path: 'guardrails.telemetry.powerSourceType',
              label: t.value('detail_fact_power_source_type'),
              value: analysisFactsV2.value.guardrails.telemetry.powerSourceType
            },
            {
              key: 'paceUsable',
              path: 'guardrails.telemetry.paceUsable',
              label: t.value('detail_fact_pace_usable'),
              value: analysisFactsV2.value.guardrails.telemetry.paceUsable
            },
            {
              key: 'gpsConfidence',
              path: 'guardrails.telemetry.gpsConfidence',
              label: t.value('detail_fact_gps_confidence'),
              value: analysisFactsV2.value.guardrails.telemetry.gpsConfidence
            },
            {
              key: 'lrBalanceUsable',
              path: 'guardrails.telemetry.lrBalanceUsable',
              label: t.value('detail_fact_lr_usable'),
              value: analysisFactsV2.value.guardrails.telemetry.lrBalanceUsable
            },
            {
              key: 'detected',
              path: 'guardrails.erg.detected',
              label: t.value('detail_fact_erg_detected'),
              value: analysisFactsV2.value.guardrails.erg.detected
            },
            {
              key: 'powerControlMode',
              path: 'guardrails.erg.powerControlMode',
              label: t.value('detail_fact_power_control'),
              value: analysisFactsV2.value.guardrails.erg.powerControlMode
            },
            {
              key: 'suppressions',
              path: 'guardrails.suppressions',
              label: t.value('detail_fact_suppressions'),
              value: analysisFactsV2.value.guardrails.suppressions
            }
          ]
        },
        {
          key: 'adherence',
          label: t.value('detail_fact_group_adherence'),
          entries: [
            {
              key: 'planLinked',
              path: 'adherence.planLinked',
              label: t.value('detail_fact_plan_linked'),
              value: analysisFactsV2.value.adherence.planLinked
            },
            {
              key: 'adherenceAssessable',
              path: 'adherence.adherenceAssessable',
              label: t.value('detail_fact_adherence_assessable'),
              value: analysisFactsV2.value.adherence.adherenceAssessable
            },
            {
              key: 'adherenceReason',
              path: 'adherence.adherenceReason',
              label: t.value('detail_fact_adherence_reason'),
              value: analysisFactsV2.value.adherence.adherenceReason
            },
            {
              key: 'completionPct',
              path: 'adherence.completionPct',
              label: t.value('detail_fact_completion'),
              value: analysisFactsV2.value.adherence.completionPct
            },
            {
              key: 'durationVsPlanPct',
              path: 'adherence.durationVsPlanPct',
              label: t.value('detail_fact_duration_vs_plan'),
              value: analysisFactsV2.value.adherence.durationVsPlanPct
            },
            {
              key: 'workIntervalHitRate',
              path: 'adherence.workIntervalHitRate',
              label: t.value('detail_fact_work_hit_rate'),
              value: analysisFactsV2.value.adherence.workIntervalHitRate
            },
            {
              key: 'recoveryHitRate',
              path: 'adherence.recoveryHitRate',
              label: t.value('detail_fact_recovery_hit_rate'),
              value: analysisFactsV2.value.adherence.recoveryHitRate
            },
            {
              key: 'targetOvershootPct',
              path: 'adherence.targetOvershootPct',
              label: t.value('detail_fact_overshoot'),
              value: analysisFactsV2.value.adherence.targetOvershootPct
            },
            {
              key: 'targetUndershootPct',
              path: 'adherence.targetUndershootPct',
              label: t.value('detail_fact_undershoot'),
              value: analysisFactsV2.value.adherence.targetUndershootPct
            },
            {
              key: 'structureMatched',
              path: 'adherence.structureMatched',
              label: t.value('detail_fact_structure_matched'),
              value: analysisFactsV2.value.adherence.structureMatched
            },
            {
              key: 'executionClassification',
              path: 'adherence.executionClassification',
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
              path: 'performanceSignals.decoupling.interpretable',
              label: t.value('detail_fact_decoupling_interpretable'),
              value: analysisFactsV2.value.performanceSignals.decoupling.interpretable
            },
            {
              key: 'decouplingReason',
              path: 'performanceSignals.decoupling.reason',
              label: t.value('detail_fact_decoupling_reason'),
              value: analysisFactsV2.value.performanceSignals.decoupling.reason
            },
            {
              key: 'decouplingEffective',
              path: 'performanceSignals.decoupling.effective',
              label: t.value('detail_fact_decoupling_effective'),
              value: analysisFactsV2.value.performanceSignals.decoupling.effective
            },
            {
              key: 'decouplingDirection',
              path: 'performanceSignals.decoupling.direction',
              label: t.value('detail_fact_decoupling_direction'),
              value: analysisFactsV2.value.performanceSignals.decoupling.direction
            },
            {
              key: 'lateSessionFadePct',
              path: 'performanceSignals.durability.lateSessionFadePct',
              label: t.value('detail_fact_late_fade'),
              value: analysisFactsV2.value.performanceSignals.durability.lateSessionFadePct
            },
            {
              key: 'firstVsLastIntervalDeltaPct',
              path: 'performanceSignals.durability.firstVsLastIntervalDeltaPct',
              label: t.value('detail_fact_first_last_delta'),
              value: analysisFactsV2.value.performanceSignals.durability.firstVsLastIntervalDeltaPct
            },
            {
              key: 'recoveryTrendScore',
              path: 'performanceSignals.durability.recoveryTrendScore',
              label: t.value('detail_fact_recovery_trend'),
              value: analysisFactsV2.value.performanceSignals.durability.recoveryTrendScore
            },
            {
              key: 'executionStabilityScore',
              path: 'performanceSignals.durability.executionStabilityScore',
              label: t.value('detail_fact_execution_stability'),
              value: analysisFactsV2.value.performanceSignals.durability.executionStabilityScore
            },
            {
              key: 'repeatabilityScore',
              path: 'performanceSignals.durability.repeatabilityScore',
              label: t.value('detail_fact_repeatability'),
              value: analysisFactsV2.value.performanceSignals.durability.repeatabilityScore
            },
            {
              key: 'dominantPowerZone',
              path: 'performanceSignals.zones.dominantPowerZone',
              label: t.value('detail_fact_dominant_power_zone'),
              value: analysisFactsV2.value.performanceSignals.zones.dominantPowerZone
            },
            {
              key: 'dominantHrZone',
              path: 'performanceSignals.zones.dominantHrZone',
              label: t.value('detail_fact_dominant_hr_zone'),
              value: analysisFactsV2.value.performanceSignals.zones.dominantHrZone
            },
            {
              key: 'timeAboveThresholdPct',
              path: 'performanceSignals.zones.timeAboveThresholdPct',
              label: t.value('detail_fact_time_above_threshold'),
              value: analysisFactsV2.value.performanceSignals.zones.timeAboveThresholdPct
            },
            {
              key: 'cadenceDriftPct',
              path: 'performanceSignals.sportSpecific.cadenceDriftPct',
              label: t.value('detail_fact_cadence_drift'),
              value: analysisFactsV2.value.performanceSignals.sportSpecific.cadenceDriftPct
            },
            {
              key: 'cadenceStabilityScore',
              path: 'performanceSignals.sportSpecific.cadenceStabilityScore',
              label: t.value('detail_fact_cadence_stability'),
              value: analysisFactsV2.value.performanceSignals.sportSpecific.cadenceStabilityScore
            },
            {
              key: 'torqueProfile',
              path: 'performanceSignals.sportSpecific.torqueProfile',
              label: t.value('detail_fact_torque_profile'),
              value: analysisFactsV2.value.performanceSignals.sportSpecific.torqueProfile
            },
            {
              key: 'pacingDriftPct',
              path: 'performanceSignals.sportSpecific.pacingDriftPct',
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
              path: 'confidence.overall',
              label: t.value('detail_fact_overall_confidence'),
              value: analysisFactsV2.value.confidence.overall
            },
            {
              key: 'computedFrom',
              path: 'confidence.debugMeta.computedFrom',
              label: t.value('detail_fact_computed_from'),
              value: analysisFactsV2.value.confidence.debugMeta.computedFrom
            },
            {
              key: 'unavailableInputs',
              path: 'confidence.debugMeta.unavailableInputs',
              label: t.value('detail_fact_unavailable_inputs'),
              value: analysisFactsV2.value.confidence.debugMeta.unavailableInputs
            },
            {
              key: 'suppressedMetrics',
              path: 'confidence.debugMeta.suppressedMetrics',
              label: t.value('detail_fact_suppressed_metrics'),
              value: analysisFactsV2.value.confidence.debugMeta.suppressedMetrics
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
            path: 'subjective.rpe',
            label: 'RPE',
            value: analysisFacts.value.subjective.rpe
          },
          {
            key: 'sessionRpeLoad',
            path: 'subjective.sessionRpeLoad',
            label: t.value('detail_fact_session_rpe_load'),
            value: analysisFacts.value.subjective.sessionRpeLoad
          },
          {
            key: 'subjectiveObjectiveGap',
            path: 'subjective.subjectiveObjectiveGap',
            label: t.value('detail_fact_subjective_gap'),
            value: analysisFacts.value.subjective.subjectiveObjectiveGap
          },
          {
            key: 'musculoskeletalToll',
            path: 'subjective.musculoskeletalToll',
            label: t.value('detail_fact_musculoskeletal'),
            value: analysisFacts.value.subjective.musculoskeletalToll
          },
          {
            key: 'impactProfile',
            path: 'subjective.impactProfile',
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
            path: 'telemetry.analysisMode',
            label: t.value('detail_fact_analysis_mode'),
            value: analysisFacts.value.telemetry.analysisMode
          },
          {
            key: 'hrUsable',
            path: 'telemetry.hrUsable',
            label: t.value('detail_fact_hr_usable'),
            value: analysisFacts.value.telemetry.hrUsable
          },
          {
            key: 'hrZeroRatio',
            path: 'telemetry.hrZeroRatio',
            label: t.value('detail_fact_hr_zero_ratio'),
            value: analysisFacts.value.telemetry.hrZeroRatio
          },
          {
            key: 'hrMissingRatio',
            path: 'telemetry.hrMissingRatio',
            label: t.value('detail_fact_hr_missing_ratio'),
            value: analysisFacts.value.telemetry.hrMissingRatio
          },
          {
            key: 'hrArtifactFlag',
            path: 'telemetry.hrArtifactFlag',
            label: t.value('detail_fact_hr_artifact_flag'),
            value: analysisFacts.value.telemetry.hrArtifactFlag
          },
          {
            key: 'powerSourceType',
            path: 'telemetry.powerSourceType',
            label: t.value('detail_fact_power_source_type'),
            value: analysisFacts.value.telemetry.powerSourceType
          },
          {
            key: 'powerAbsoluteUsable',
            path: 'telemetry.powerAbsoluteUsable',
            label: t.value('detail_fact_power_absolute'),
            value: analysisFacts.value.telemetry.powerAbsoluteUsable
          },
          {
            key: 'powerRelativeUsable',
            path: 'telemetry.powerRelativeUsable',
            label: t.value('detail_fact_power_relative'),
            value: analysisFacts.value.telemetry.powerRelativeUsable
          },
          {
            key: 'lrBalanceUsable',
            path: 'telemetry.lrBalanceUsable',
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
            path: 'physiology.normalHrLagExpected',
            label: t.value('detail_fact_hr_lag_expected'),
            value: analysisFacts.value.physiology.normalHrLagExpected
          },
          {
            key: 'normalHrLagDetected',
            path: 'physiology.normalHrLagDetected',
            label: t.value('detail_fact_hr_lag_detected'),
            value: analysisFacts.value.physiology.normalHrLagDetected
          },
          {
            key: 'steadyStateSegmentsAvailable',
            path: 'physiology.steadyStateSegmentsAvailable',
            label: t.value('detail_fact_steady_segments'),
            value: analysisFacts.value.physiology.steadyStateSegmentsAvailable
          },
          {
            key: 'warmupExcludedMinutes',
            path: 'physiology.warmupExcludedMinutes',
            label: t.value('detail_fact_warmup_excluded'),
            value: analysisFacts.value.physiology.warmupExcludedMinutes
          },
          {
            key: 'decouplingValid',
            path: 'physiology.decouplingValid',
            label: t.value('detail_fact_decoupling_valid'),
            value: analysisFacts.value.physiology.decouplingValid
          },
          {
            key: 'decouplingEffective',
            path: 'physiology.decouplingEffective',
            label: t.value('detail_fact_decoupling_effective'),
            value: analysisFacts.value.physiology.decouplingEffective
          },
          {
            key: 'decouplingDirection',
            path: 'physiology.decouplingDirection',
            label: t.value('detail_fact_decoupling_direction'),
            value: analysisFacts.value.physiology.decouplingDirection
          },
          {
            key: 'decouplingConfidence',
            path: 'physiology.decouplingConfidence',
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
            path: 'lrBalance.sourceSemantics',
            label: t.value('detail_fact_source_semantics'),
            value: analysisFacts.value.lrBalance.sourceSemantics
          },
          {
            key: 'inversionSuspected',
            path: 'lrBalance.inversionSuspected',
            label: t.value('detail_fact_inversion_suspected'),
            value: analysisFacts.value.lrBalance.inversionSuspected
          },
          {
            key: 'correctedLeftPct',
            path: 'lrBalance.correctedLeftPct',
            label: t.value('detail_fact_corrected_left'),
            value: analysisFacts.value.lrBalance.correctedLeftPct
          },
          {
            key: 'correctedRightPct',
            path: 'lrBalance.correctedRightPct',
            label: t.value('detail_fact_corrected_right'),
            value: analysisFacts.value.lrBalance.correctedRightPct
          },
          {
            key: 'interpretationMode',
            path: 'lrBalance.interpretationMode',
            label: t.value('detail_fact_interpretation_mode'),
            value: analysisFacts.value.lrBalance.interpretationMode
          },
          {
            key: 'correctionReason',
            path: 'lrBalance.correctionReason',
            label: t.value('detail_fact_correction_reason'),
            value: analysisFacts.value.lrBalance.correctionReason
          }
        ]
      },
      {
        key: 'erg',
        label: 'ERG',
        entries: [
          {
            key: 'detected',
            path: 'erg.detected',
            label: t.value('detail_fact_group_detected'),
            value: analysisFacts.value.erg.detected
          },
          {
            key: 'confidence',
            path: 'erg.confidence',
            label: t.value('detail_fact_group_confidence'),
            value: analysisFacts.value.erg.confidence
          },
          {
            key: 'source',
            path: 'erg.source',
            label: t.value('detail_fact_source'),
            value: analysisFacts.value.erg.source
          },
          {
            key: 'powerControlMode',
            path: 'erg.powerControlMode',
            label: t.value('detail_fact_power_control'),
            value: analysisFacts.value.erg.powerControlMode
          },
          {
            key: 'reasons',
            path: 'erg.reasons',
            label: t.value('detail_fact_reasons'),
            value: analysisFacts.value.erg.reasons
          }
        ]
      },
      {
        key: 'debugMeta',
        label: t.value('detail_fact_group_debug'),
        entries: [
          {
            key: 'computedFrom',
            path: 'debugMeta.computedFrom',
            label: t.value('detail_fact_computed_from'),
            value: analysisFacts.value.debugMeta.computedFrom
          },
          {
            key: 'unavailableInputs',
            path: 'debugMeta.unavailableInputs',
            label: t.value('detail_fact_unavailable_inputs'),
            value: analysisFacts.value.debugMeta.unavailableInputs
          },
          {
            key: 'disabledInterpretations',
            path: 'debugMeta.disabledInterpretations',
            label: t.value('detail_fact_disabled_interpretations'),
            value: analysisFacts.value.debugMeta.disabledInterpretations
          }
        ]
      }
    ]
  })

  function formatFactValue(value: unknown) {
    if (value === null || value === undefined || value === '') return t.value('detail_unavailable')
    if (typeof value === 'boolean') return value ? t.value('trainer_yes') : t.value('trainer_no')
    if (typeof value === 'number') return Number.isInteger(value) ? String(value) : value.toFixed(2)
    if (Array.isArray(value)) return value.length > 0 ? value.join(', ') : t.value('detail_none')
    return String(value)
  }

  function getFactBadgeColor(value: boolean) {
    return value ? 'success' : 'warning'
  }

  function getSummaryBadgeColor(value: unknown) {
    return typeof value === 'boolean' ? getFactBadgeColor(value) : 'neutral'
  }

  const analysisFactsSummaryBadges = computed(() => {
    if (analysisFactsV2.value) {
      return [
        {
          key: 'hrUsable',
          label: t.value('detail_fact_hr_usable'),
          value: analysisFactsV2.value.guardrails.telemetry.hrUsable
        },
        {
          key: 'primaryArchetype',
          label: t.value('detail_fact_archetype'),
          value: analysisFactsV2.value.guardrails.archetype.primaryArchetype
        },
        {
          key: 'executionClassification',
          label: t.value('detail_fact_execution'),
          value: analysisFactsV2.value.adherence.executionClassification
        },
        {
          key: 'decouplingInterpretable',
          label: t.value('detail_fact_decoupling'),
          value: analysisFactsV2.value.performanceSignals.decoupling.interpretable
        }
      ]
    }

    if (!analysisFacts.value) return []
    return [
      {
        key: 'hrUsable',
        label: t.value('detail_fact_hr_usable'),
        value: analysisFacts.value.telemetry.hrUsable
      },
      {
        key: 'analysisMode',
        label: t.value('detail_fact_analysis_mode'),
        value: analysisFacts.value.telemetry.analysisMode
      },
      {
        key: 'lrMode',
        label: t.value('detail_fact_lr_mode'),
        value: analysisFacts.value.lrBalance.interpretationMode
      }
    ]
  })

  const promptDecisions = computed(
    () =>
      analysisFactsV2.value?.confidence?.debugMeta?.promptDecisions ||
      analysisFacts.value?.debugMeta?.promptDecisions ||
      {}
  )
  const includedPromptFactsCount = computed(
    () => Object.values(promptDecisions.value).filter((decision: any) => decision.include).length
  )
  const ignoredPromptFactsCount = computed(
    () => Object.values(promptDecisions.value).filter((decision: any) => !decision.include).length
  )

  function getPromptDecision(path: string) {
    return (
      promptDecisions.value[path] || {
        include: false,
        reason: t.value('detail_no_prompt_decision')
      }
    )
  }

  function getPromptDecisionInclude(path: string) {
    return getPromptDecision(path).include
  }

  function getPromptDecisionReason(path: string) {
    return getPromptDecision(path).reason
  }

  function getPromptDecisionValueClass(path: string) {
    return getPromptDecisionInclude(path) ? 'text-success' : 'text-muted'
  }
</script>

<template>
  <div class="border-t border-default pt-5">
    <div class="flex flex-col gap-5">
      <div class="flex items-center justify-between gap-4 flex-wrap">
        <div class="flex items-center gap-2">
          <UIcon name="i-ph-flask-bold" class="w-5 h-5 text-muted" />
          <div class="flex flex-col">
            <h3 class="text-base font-semibold text-highlighted">
              {{ t('detail_facts_title') }}
            </h3>
            <div class="text-xs font-medium text-muted">
              {{ t('detail_facts_subtitle') }}
            </div>
          </div>
        </div>
        <div class="flex items-center gap-2">
          <UBadge color="primary" variant="soft" class="font-semibold text-xs">
            {{ t('detail_facts_schema', { version: analysisFactsVersionLabel }) }}
          </UBadge>
          <UBadge color="success" variant="soft" class="font-semibold text-xs">
            {{ t('detail_facts_included', { count: includedPromptFactsCount }) }}
          </UBadge>
          <UBadge color="neutral" variant="soft" class="font-semibold text-xs">
            {{ t('detail_facts_ignored', { count: ignoredPromptFactsCount }) }}
          </UBadge>
          <UButton
            color="neutral"
            variant="ghost"
            size="sm"
            class="font-semibold text-xs"
            :icon="analysisFactsOpen ? 'i-ph-caret-up-bold' : 'i-ph-caret-down-bold'"
            :label="analysisFactsOpen ? t('detail_hide_facts') : t('detail_show_facts')"
            @click="
              () => {
                analysisFactsOpen = !analysisFactsOpen
              }
            "
          />
        </div>
      </div>

      <div v-if="!analysisFactsOpen" class="rounded-xl bg-warning/5 p-4">
        <div class="text-xs font-semibold text-warning mb-2">
          {{ t('detail_collapsed_summary') }}
        </div>
        <div class="flex flex-wrap gap-2">
          <UBadge
            v-for="badge in analysisFactsSummaryBadges"
            :key="badge.key"
            :color="getSummaryBadgeColor(badge.value)"
            variant="soft"
            class="font-semibold text-xs"
          >
            {{ badge.label }}: {{ formatFactValue(badge.value) }}
          </UBadge>
        </div>
      </div>

      <div v-else class="space-y-4">
        <div class="flex flex-wrap gap-2 mb-1">
          <UBadge
            v-for="badge in analysisFactsSummaryBadges"
            :key="badge.key"
            :color="getSummaryBadgeColor(badge.value)"
            variant="soft"
            class="font-semibold text-xs"
          >
            {{ badge.label }}: {{ formatFactValue(badge.value) }}
          </UBadge>
        </div>

        <div class="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <div v-for="group in analysisFactsGroups" :key="group.key" class="overflow-hidden">
            <div class="px-4 py-3 bg-muted border-b border-default">
              <h4 class="text-sm font-semibold text-highlighted">
                {{ group.label }}
              </h4>
            </div>
            <div class="px-4 py-3 space-y-2">
              <div
                v-for="entry in group.entries"
                :key="entry.key"
                class="flex items-start justify-between gap-4 text-xs"
              >
                <UTooltip
                  :text="analysisFactTooltips[entry.key] || entry.label"
                  :popper="{ placement: 'top' }"
                  :ui="{ content: 'w-[280px] h-auto whitespace-normal' }"
                  arrow
                >
                  <div
                    class="font-semibold text-muted border-b border-dashed border-accented inline-block cursor-help"
                  >
                    {{ entry.label }}
                  </div>
                </UTooltip>
                <span class="sr-only">{{ analysisFactTooltips[entry.key] }}</span>
                <UTooltip
                  :text="getPromptDecisionReason(entry.path)"
                  :popper="{ placement: 'left' }"
                  :ui="{ content: 'w-[260px] h-auto whitespace-normal' }"
                  arrow
                >
                  <div
                    class="text-right font-medium cursor-help"
                    :class="getPromptDecisionValueClass(entry.path)"
                  >
                    {{ formatFactValue(entry.value) }}
                    <span class="sr-only">{{ getPromptDecisionReason(entry.path) }}</span>
                  </div>
                </UTooltip>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
