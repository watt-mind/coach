<script setup lang="ts">
  import { computed, ref } from 'vue'
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('chat')
  const { formatWeight, getUserDateFromLocal, timezone } = useFormat()

  interface SummaryStat {
    label: string
    value: string | number
  }

  interface ListItem {
    id?: string
    title: string
    subtitle?: string
    badges?: string[]
    description?: string
  }

  interface DetailRow {
    label: string
    value: string
  }

  const props = defineProps<{
    toolName: string
    args?: Record<string, any>
    response?: any
    status?: 'loading' | 'success' | 'error'
  }>()

  const isExpanded = ref(false)
  const showRaw = ref(false)

  const workoutToolNames = new Set([
    'get_recent_workouts',
    'search_workouts',
    'get_workout_details',
    'get_workout_analysis',
    'analyze_activity',
    'update_workout_notes',
    'update_workout',
    'get_workout_streams',
    'create_manual_workout',
    'update_workout_plan_link',
    'delete_workout'
  ])

  const planningToolNames = new Set([
    'get_planned_workouts',
    'search_planned_workouts',
    'get_current_plan',
    'swap_planned_workouts',
    'skip_planned_workout',
    'delete_planned_workout',
    'modify_training_plan_structure',
    'update_training_week',
    'generate_training_week',
    'get_generation_status',
    'get_goals_and_events',
    'create_goal',
    'update_goal',
    'create_event',
    'update_event'
  ])

  const recommendationToolNames = new Set([
    'recommend_workout',
    'get_recommendation_details',
    'list_pending_recommendations'
  ])

  const nutritionToolNames = new Set([
    'get_nutrition_log',
    'log_nutrition_meal',
    'log_hydration_intake',
    'delete_hydration',
    'delete_nutrition_item',
    'patch_nutrition_items',
    'get_fueling_recommendations',
    'get_metabolic_strategy',
    'get_daily_fueling_status',
    'get_meal_recommendations',
    'lock_meal_to_plan'
  ])

  const wellnessToolNames = new Set([
    'get_wellness_metrics',
    'update_daily_wellness',
    'record_wellness_event',
    'get_wellness_events',
    'update_wellness_event',
    'delete_wellness_event'
  ])

  const profileToolNames = new Set([
    'get_user_profile',
    'generate_athlete_profile',
    'update_user_profile',
    'get_sport_settings',
    'update_sport_settings'
  ])

  const availabilityToolNames = new Set([
    'get_training_availability',
    'update_training_availability'
  ])

  const utilityToolNames = new Set([
    'perform_calculation',
    'get_current_time',
    'resolve_temporal_reference'
  ])

  const payload = computed(() => props.response || {})

  const { formatToolName } = useToolName()
  const { formatLocalizedDate } = useLocalizedDate()

  /** A time without an offset is the athlete's local time. */
  const parseInstant = (value: string) => {
    const local = value.trim().match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)$/)
    return local ? getUserDateFromLocal(local[1]!, local[2]) : new Date(value)
  }

  const formatDateTime = (value: unknown) => {
    if (typeof value !== 'string' || !value.trim()) return undefined
    const parsed = parseInstant(value)
    if (Number.isNaN(parsed.getTime())) return value
    return formatLocalizedDate(parsed, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone: timezone.value
    })
  }

  const formatDateOnly = (value: unknown) => {
    if (typeof value !== 'string' || !value.trim()) return undefined
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value
    const parsed = parseInstant(value)
    if (Number.isNaN(parsed.getTime())) return value
    return formatLocalizedDate(parsed, {
      month: 'short',
      day: 'numeric',
      // Calendar dates are stored as UTC midnight
      timeZone: /T00:00:00(\.0+)?Z$/.test(value) ? 'UTC' : timezone.value
    })
  }

  const formatDuration = (value: unknown) => {
    if (typeof value === 'string' && value.trim()) return value
    if (typeof value !== 'number' || Number.isNaN(value) || value <= 0) return undefined
    const totalMinutes = Math.round(value / 60)
    if (totalMinutes >= 60) {
      const hours = Math.floor(totalMinutes / 60)
      const minutes = totalMinutes % 60
      return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`
    }
    if (value >= 60) return `${totalMinutes} min`
    return `${Math.round(value)} sec`
  }

  const formatBadgeValue = (label: string, value: unknown) => {
    if (value === undefined || value === null || value === '') return undefined
    if (typeof value === 'number') return `${label} ${formatNumber(value)}`
    return `${label} ${value}`
  }

  const asArray = (value: any): any[] => {
    if (Array.isArray(value)) return value
    if (value && typeof value === 'object' && Array.isArray(value.items)) return value.items
    return []
  }

  const domain = computed<
    | 'workouts'
    | 'planning'
    | 'recommendations'
    | 'nutrition'
    | 'wellness'
    | 'profile'
    | 'availability'
    | 'utility'
    | 'other'
  >(() => {
    if (workoutToolNames.has(props.toolName)) return 'workouts'
    if (planningToolNames.has(props.toolName)) return 'planning'
    if (recommendationToolNames.has(props.toolName)) return 'recommendations'
    if (nutritionToolNames.has(props.toolName)) return 'nutrition'
    if (wellnessToolNames.has(props.toolName)) return 'wellness'
    if (profileToolNames.has(props.toolName)) return 'profile'
    if (availabilityToolNames.has(props.toolName)) return 'availability'
    if (utilityToolNames.has(props.toolName)) return 'utility'
    return 'other'
  })

  const iconName = computed(() => {
    switch (domain.value) {
      case 'workouts':
        return 'i-ph-person-simple-bike-bold'
      case 'planning':
        return 'i-ph-calendar-dots-bold'
      case 'recommendations':
        return 'i-ph-lightbulb-bold'
      case 'nutrition':
        return 'i-ph-fork-knife-bold'
      case 'wellness':
        return 'i-ph-heart-bold'
      case 'profile':
        return 'i-ph-user-circle-bold'
      case 'availability':
        return 'i-ph-clock-bold'
      case 'utility':
        return 'i-ph-calculator-bold'
      default:
        return 'i-ph-wrench-bold'
    }
  })

  const accentClass = computed(() => {
    switch (domain.value) {
      case 'workouts':
        return 'text-info'
      case 'planning':
        return 'text-info'
      case 'recommendations':
        return 'text-warning'
      case 'nutrition':
        return 'text-success'
      case 'wellness':
        return 'text-error'
      case 'profile':
        return 'text-muted'
      case 'availability':
        return 'text-info'
      case 'utility':
        return 'text-toned'
      default:
        return 'text-primary'
    }
  })

  const hasError = computed(() => {
    return (
      props.status === 'error' ||
      !!payload.value?.error ||
      !!payload.value?.message?.toLowerCase?.().includes('failed')
    )
  })

  const isCancelled = computed(() => {
    const errorMsg = String(payload.value?.error || '')
    const responseMsg = String(payload.value?.message || '')
    return (
      errorMsg.toLowerCase().includes('cancelled') ||
      errorMsg.toLowerCase().includes('declined') ||
      responseMsg.toLowerCase().includes('cancelled') ||
      responseMsg.toLowerCase().includes('declined')
    )
  })

  const summaryText = computed(() => {
    if (props.status === 'loading') return t.value('card_working')
    if (isCancelled.value)
      return payload.value?.error || payload.value?.message || t.value('card_action_cancelled')
    if (hasError.value)
      return payload.value?.error || payload.value?.message || t.value('card_tool_failed')

    if (typeof payload.value?.message === 'string' && payload.value.message.trim()) {
      return payload.value.message
    }

    switch (props.toolName) {
      case 'get_recent_workouts':
        return t.value('card_fetched_workouts', { count: payload.value?.count ?? 0 })
      case 'search_workouts':
      case 'get_planned_workouts':
      case 'search_planned_workouts':
        return t.value('card_found_results', { count: items.value.length })
      case 'get_current_plan':
        return payload.value?.plan?.summary || t.value('card_plan_loaded')
      case 'update_training_week':
        return payload.value?.message || t.value('card_week_updated')
      case 'recommend_workout':
        return payload.value?.recommendation?.description || t.value('card_recommendation_ready')
      case 'list_pending_recommendations':
        return t.value('card_loaded_recommendations', {
          count: payload.value?.count ?? items.value.length
        })
      case 'get_nutrition_log':
        return t.value('card_loaded_nutrition_days', { count: payload.value?.count ?? 0 })
      case 'get_wellness_metrics':
        return t.value('card_loaded_wellness_entries', { count: payload.value?.count ?? 0 })
      case 'get_wellness_events':
        return t.value('card_loaded_wellness_events', { count: payload.value?.count ?? 0 })
      case 'get_training_availability':
        return items.value.length > 0
          ? t.value('card_loaded_availability_days', { count: items.value.length })
          : payload.value?.suggestion || t.value('card_availability_loaded')
      case 'get_user_profile':
        return t.value('card_profile_loaded')
      case 'get_sport_settings':
        return t.value('card_loaded_sport_profiles', { count: payload.value?.count ?? 0 })
      case 'perform_calculation':
        return payload.value?.result !== undefined
          ? t.value('card_result_value', { value: String(payload.value.result) })
          : t.value('card_calculation_done')
      case 'get_current_time':
        return (
          payload.value?.context_hint ||
          payload.value?.local_formatted ||
          t.value('card_time_loaded')
        )
      default:
        if (payload.value?.success) return t.value('card_operation_done')
        if (payload.value?.count !== undefined)
          return t.value('card_items_returned', { count: payload.value.count })
        if (items.value.length > 0)
          return t.value('card_items_available', { count: items.value.length })
        return t.value('card_structured_response')
    }
  })

  const stats = computed<SummaryStat[]>(() => {
    const response = payload.value
    const values: SummaryStat[] = []

    switch (props.toolName) {
      case 'get_nutrition_log':
        values.push(
          { label: t.value('label_days'), value: response.count ?? 0 },
          { label: t.value('label_calories'), value: formatNumber(response.totals?.calories || 0) },
          {
            label: t.value('label_protein'),
            value: `${formatNumber(response.totals?.protein || 0)} g`
          },
          {
            label: t.value('label_carbs'),
            value: `${formatNumber(response.totals?.carbs || 0)} g`
          },
          {
            label: t.value('label_water'),
            value: `${formatNumber(response.totals?.water_ml || 0)} ml`
          }
        )
        break
      case 'log_nutrition_meal':
        values.push(
          {
            label: t.value('label_items'),
            value: Array.isArray(response.current_meal_items)
              ? response.current_meal_items.length
              : 0
          },
          { label: t.value('label_calories'), value: formatNumber(response.totals?.calories || 0) },
          {
            label: t.value('label_protein'),
            value: `${formatNumber(response.totals?.protein || 0)} g`
          },
          { label: t.value('label_carbs'), value: `${formatNumber(response.totals?.carbs || 0)} g` }
        )
        break
      case 'get_wellness_metrics':
      case 'get_wellness_events':
        values.push({
          label: t.value('label_entries'),
          value: response.count ?? items.value.length
        })
        break
      case 'get_recent_workouts':
      case 'get_planned_workouts':
        values.push({ label: t.value('label_count'), value: response.count ?? items.value.length })
        break
      case 'get_current_plan':
        values.push(
          {
            label: t.value('label_days'),
            value: response.plan?.days_planned ?? response.plan?.days?.length ?? 0
          },
          { label: t.value('label_workouts'), value: response.plan?.workout_count ?? 0 },
          { label: 'TSS', value: response.plan?.total_tss ?? 0 }
        )
        break
      case 'update_training_week':
        values.push(
          { label: t.value('label_week'), value: response.week?.week_number ?? '--' },
          { label: 'TSS', value: response.week?.tss_target ?? '--' },
          { label: t.value('label_volume'), value: response.week?.volume_target_minutes ?? '--' }
        )
        break
      case 'recommend_workout':
        values.push(
          {
            label: t.value('label_duration'),
            value: `${response.recommendation?.duration_minutes ?? 0} min`
          },
          { label: 'TSS', value: response.recommendation?.tss ?? 0 }
        )
        break
      case 'list_pending_recommendations':
        values.push({ label: t.value('label_active'), value: response.count ?? items.value.length })
        break
      case 'get_sport_settings':
        values.push({ label: t.value('label_profiles'), value: response.count ?? 0 })
        break
      case 'get_current_time':
        values.push(
          { label: t.value('label_local_time'), value: response.local_time || '--:--' },
          {
            label: t.value('label_timezone'),
            value: response.timezone || t.value('label_unknown')
          },
          { label: t.value('label_context'), value: response.time_of_day || 'n/a' }
        )
        break
      case 'perform_calculation':
        if (response.result !== undefined)
          values.push({ label: t.value('label_result'), value: String(response.result) })
        break
      default:
        if (response.count !== undefined)
          values.push({ label: t.value('label_count'), value: response.count })
        if (response.success !== undefined)
          values.push({
            label: t.value('label_success'),
            value: response.success ? t.value('label_yes') : t.value('label_no')
          })
    }

    return values.filter(
      (item) => item.value !== undefined && item.value !== null && item.value !== ''
    )
  })

  const items = computed<ListItem[]>(() => {
    const response = payload.value

    if (props.toolName === 'get_recent_workouts') {
      return asArray(response.workouts).map((workout: any) => ({
        id: workout.id,
        title: workout.title || t.value('card_title_workout'),
        subtitle: [workout.date, workout.sport].filter(Boolean).join(' • '),
        badges: [
          formatDuration(workout.duration),
          formatBadgeValue('TSS', workout.tss),
          formatBadgeValue('RPE', workout.rpe),
          workout.intensity || workout.feel
        ].filter(Boolean) as string[]
      }))
    }

    if (props.toolName === 'search_workouts') {
      return asArray(response.workouts ?? response).map((workout: any) => ({
        id: workout.id,
        title: workout.title || t.value('card_title_workout'),
        subtitle: [workout.date, workout.sport].filter(Boolean).join(' • '),
        badges: [formatDuration(workout.duration), formatBadgeValue('TSS', workout.tss)].filter(
          Boolean
        ) as string[]
      }))
    }

    if (props.toolName === 'get_workout_details') {
      return [
        {
          id: response.id,
          title: response.title || t.value('card_title_workout_details'),
          subtitle: [response.date, response.type].filter(Boolean).join(' • '),
          badges: [
            formatDuration(response.durationSec),
            formatBadgeValue('TSS', response.tss),
            formatBadgeValue('IF', response.intensityFactor),
            formatBadgeValue(t.value('label_score'), response.overallScore)
          ].filter(Boolean) as string[],
          description: response.description || response.summary
        }
      ].filter((item) => item.title || item.description)
    }

    if (props.toolName === 'get_workout_analysis') {
      return [
        {
          id: response.id,
          title: response.title || t.value('card_title_workout_analysis'),
          subtitle: response.date,
          badges: [
            formatBadgeValue(t.value('label_overall'), response.overallScore),
            formatBadgeValue(t.value('label_technical'), response.technicalScore),
            formatBadgeValue(t.value('label_effort'), response.effortScore),
            formatBadgeValue(t.value('label_pacing'), response.pacingScore)
          ].filter(Boolean) as string[],
          description:
            response.overallQualityExplanation ||
            response.aiAnalysis ||
            response.executionConsistencyExplanation
        }
      ]
    }

    if (props.toolName === 'get_workout_streams') {
      return [
        {
          title: t.value('card_title_workout_streams'),
          badges: [
            response.avgPacePerKm
              ? t.value('card_badge_avg_pace', { value: response.avgPacePerKm })
              : undefined,
            response.paceVariability
              ? t.value('card_badge_pace_var', { value: response.paceVariability })
              : undefined,
            Array.isArray(response.hrZoneTimes)
              ? t.value('card_badge_hr_zones', { count: response.hrZoneTimes.length })
              : undefined,
            Array.isArray(response.powerZoneTimes)
              ? t.value('card_badge_power_zones', { count: response.powerZoneTimes.length })
              : undefined
          ].filter(Boolean) as string[],
          description: response.pacingStrategy
            ? t.value('card_pacing_detail', { value: JSON.stringify(response.pacingStrategy) })
            : undefined
        }
      ]
    }

    if (props.toolName === 'get_planned_workouts') {
      return asArray(response.workouts).map((workout: any) => ({
        id: workout.id,
        title: workout.title || t.value('card_title_planned_workout'),
        subtitle: [workout.date, workout.time, workout.type].filter(Boolean).join(' • '),
        badges: [workout.duration, formatBadgeValue('TSS', workout.tss)].filter(
          Boolean
        ) as string[],
        description: workout.description
      }))
    }

    if (props.toolName === 'search_planned_workouts') {
      return asArray(response.workouts ?? response).map((workout: any) => ({
        id: workout.id,
        title: workout.title || t.value('card_title_planned_workout'),
        subtitle: [workout.date, workout.time, workout.type].filter(Boolean).join(' • '),
        badges: [workout.duration].filter(Boolean) as string[],
        description: workout.description
      }))
    }

    if (props.toolName === 'get_current_plan') {
      return asArray(response.plan?.days).map((day: any, index: number) => {
        const sessions = asArray(day.workouts || day.sessions)
        // A generated plan has one entry per workout, with its fields on the day itself.
        const isWorkoutEntry = day.workoutType && String(day.workoutType).toLowerCase() !== 'rest'
        const workouts = sessions.length === 0 && isWorkoutEntry ? [day] : sessions
        const firstTitles = workouts
          .map((item: any) => item?.title || item?.name)
          .filter(Boolean)
          .slice(0, 2)
          .join(', ')

        return {
          id: `${day.date || day.day || ''}-${index}`,
          title: day.day || day.date || t.value('card_day_number', { number: index + 1 }),
          subtitle: day.day ? day.date : undefined,
          badges: [
            workouts.length > 0
              ? t.value('card_badge_workouts', { count: workouts.length })
              : t.value('card_badge_rest_open'),
            isWorkoutEntry ? formatDuration(day.durationMinutes * 60) : undefined,
            formatBadgeValue('TSS', day.tss || day.totalTss || day.targetTSS || undefined)
          ].filter(Boolean) as string[],
          description: firstTitles || day.notes || day.summary || day.title
        }
      })
    }

    if (props.toolName === 'update_training_week' && response.week) {
      return [
        {
          id: response.week.id,
          title:
            response.week.plan_name ||
            t.value('card_week_number', { number: response.week.week_number || '' }).trim(),
          subtitle: [response.week.start_date, response.week.end_date].filter(Boolean).join(' • '),
          badges: [
            formatBadgeValue('TSS', response.week.tss_target),
            response.week.volume_target_minutes
              ? `${response.week.volume_target_minutes} min`
              : undefined,
            response.week.is_recovery ? t.value('card_badge_recovery_week') : undefined
          ].filter(Boolean) as string[],
          description: response.week.focus_label || response.week.focus_key || undefined
        }
      ]
    }

    if (props.toolName === 'recommend_workout') {
      return response.recommendation
        ? [
            {
              title: response.recommendation.title || t.value('card_title_workout_recommendation'),
              badges: [
                response.recommendation.duration_minutes
                  ? `${response.recommendation.duration_minutes} min`
                  : undefined,
                formatBadgeValue('TSS', response.recommendation.tss)
              ].filter(Boolean) as string[],
              description: response.recommendation.description
            }
          ]
        : []
    }

    if (props.toolName === 'get_recommendation_details') {
      return response && !response.error
        ? [
            {
              id: response.id,
              title:
                response.title || response.name || t.value('card_title_recommendation_details'),
              subtitle: [response.status, response.priority].filter(Boolean).join(' • '),
              badges: [
                response.metric || undefined,
                response.kind || undefined,
                formatBadgeValue(t.value('label_score'), response.score)
              ].filter(Boolean) as string[],
              description: response.description || response.summary || response.rationale
            }
          ]
        : []
    }

    if (props.toolName === 'list_pending_recommendations') {
      return asArray(response.recommendations).map((recommendation: any) => ({
        id: recommendation.id,
        title: recommendation.title || recommendation.name || t.value('card_title_recommendation'),
        subtitle: [recommendation.status, recommendation.priority].filter(Boolean).join(' • '),
        badges: [
          recommendation.metric || undefined,
          recommendation.kind || undefined,
          formatBadgeValue(t.value('label_score'), recommendation.score)
        ].filter(Boolean) as string[],
        description:
          recommendation.description || recommendation.summary || recommendation.rationale
      }))
    }

    if (props.toolName === 'get_nutrition_log') {
      return asArray(response.entries).map((entry: any) => {
        const mealCount = Object.values(entry.meals || {}).reduce((sum: number, meal: any) => {
          return sum + (Array.isArray(meal) ? meal.length : 0)
        }, 0)

        return {
          id: entry.id,
          title: entry.date || t.value('card_title_nutrition_day'),
          badges: [
            formatBadgeValue('kcal', entry.macros?.calories),
            formatBadgeValue(
              'P',
              entry.macros?.protein
                ? `${formatNumber(entry.macros.protein, 2, { trimZeros: true })} g`
                : undefined
            ),
            formatBadgeValue(
              'C',
              entry.macros?.carbs
                ? `${formatNumber(entry.macros.carbs, 2, { trimZeros: true })} g`
                : undefined
            ),
            mealCount > 0 ? t.value('card_badge_items', { count: mealCount }) : undefined
          ].filter(Boolean) as string[],
          description: entry.ai_analysis
        }
      })
    }

    if (props.toolName === 'log_nutrition_meal') {
      return asArray(response.current_meal_items).map((item: any) => ({
        id: item.id,
        title: item.name || t.value('card_title_meal_item'),
        subtitle: formatDateTime(item.logged_at),
        badges: [
          formatBadgeValue('kcal', item.calories),
          formatBadgeValue(
            'P',
            item.protein ? `${formatNumber(item.protein, 2, { trimZeros: true })} g` : undefined
          ),
          formatBadgeValue(
            'C',
            item.carbs ? `${formatNumber(item.carbs, 2, { trimZeros: true })} g` : undefined
          ),
          formatBadgeValue(
            t.value('label_water'),
            item.water_ml ? `${formatNumber(item.water_ml, 2, { trimZeros: true })} ml` : undefined
          )
        ].filter(Boolean) as string[],
        description: item.quantity || item.absorptionType
      }))
    }

    if (props.toolName === 'log_hydration_intake') {
      return response
        ? [
            {
              title: t.value('card_title_hydration_updated'),
              badges: [
                formatBadgeValue(
                  t.value('label_water'),
                  `${response.total_water_ml || response.water_ml || response.volume_ml || 0} ml`
                )
              ].filter(Boolean) as string[],
              description: response.date || props.args?.date
            }
          ]
        : []
    }

    if (props.toolName === 'get_wellness_metrics') {
      return asArray(response.metrics).map((metric: any) => ({
        title: metric.date || t.value('card_title_wellness_entry'),
        badges: [
          formatBadgeValue(t.value('label_recovery'), metric.recovery?.recovery_score),
          formatBadgeValue('HRV', metric.recovery?.hrv),
          formatBadgeValue(
            t.value('label_sleep'),
            metric.sleep?.hours != null
              ? `${formatNumber(metric.sleep.hours, 2, { trimZeros: true })} h`
              : undefined
          ),
          formatBadgeValue(t.value('label_readiness'), metric.recovery?.readiness)
        ].filter(Boolean) as string[],
        description: [
          formatBadgeValue(t.value('label_fatigue'), metric.subjective?.fatigue),
          formatBadgeValue(t.value('label_stress'), metric.subjective?.stress),
          formatBadgeValue(t.value('label_mood'), metric.subjective?.mood)
        ]
          .filter(Boolean)
          .join(' • ')
      }))
    }

    if (props.toolName === 'update_daily_wellness') {
      const { values } = response
      return values
        ? [
            {
              title: response.date || t.value('card_title_wellness_entry'),
              badges: [
                formatBadgeValue(
                  t.value('label_sleep'),
                  values.sleep_hours != null
                    ? `${formatNumber(values.sleep_hours, 2, { trimZeros: true })} h`
                    : undefined
                ),
                formatBadgeValue(t.value('label_sleep_quality'), values.sleep_quality),
                formatBadgeValue(t.value('label_resting_hr'), values.resting_hr),
                formatBadgeValue('HRV', values.hrv),
                formatBadgeValue(t.value('label_mood'), values.mood),
                formatBadgeValue(t.value('label_motivation'), values.motivation),
                formatBadgeValue(t.value('label_fatigue'), values.fatigue),
                formatBadgeValue(t.value('label_soreness'), values.soreness),
                formatBadgeValue(t.value('label_stress'), values.stress)
              ].filter(Boolean) as string[]
            }
          ]
        : []
    }

    if (props.toolName === 'record_wellness_event' || props.toolName === 'update_wellness_event') {
      return response.event
        ? [
            {
              id: response.event.id,
              title: response.event.category || t.value('card_title_wellness_event'),
              subtitle: formatDateTime(response.event.timestamp),
              badges: [formatBadgeValue(t.value('label_severity'), response.event.severity)].filter(
                Boolean
              ) as string[],
              description:
                response.remediation || response.analysis?.summary || response.analysis?.rootCause
            }
          ]
        : []
    }

    if (props.toolName === 'get_wellness_events') {
      return asArray(response.events).map((event: any) => ({
        id: event.id,
        title: event.category || t.value('card_title_wellness_event'),
        subtitle: [event.event_type, formatDateTime(event.timestamp)].filter(Boolean).join(' • '),
        badges: [formatBadgeValue(t.value('label_severity'), event.severity)].filter(
          Boolean
        ) as string[],
        description: event.description
      }))
    }

    if (props.toolName === 'get_training_availability') {
      return asArray(response.availability).map((day: any) => ({
        id: String(day.day_of_week ?? day.day),
        title: day.day || t.value('card_title_day'),
        badges: [
          day.morning ? t.value('card_badge_morning') : undefined,
          day.afternoon ? t.value('card_badge_afternoon') : undefined,
          day.evening ? t.value('card_badge_evening') : undefined,
          Array.isArray(day.slots)
            ? t.value('card_badge_slots', { count: day.slots.length })
            : undefined
        ].filter(Boolean) as string[],
        description: day.notes
      }))
    }

    if (props.toolName === 'update_training_availability') {
      return response.availability
        ? [
            {
              title: response.availability.day || t.value('card_title_availability_updated'),
              badges: [
                response.availability.morning ? t.value('card_badge_morning') : undefined,
                response.availability.afternoon ? t.value('card_badge_afternoon') : undefined,
                response.availability.evening ? t.value('card_badge_evening') : undefined,
                Array.isArray(response.availability.slots)
                  ? t.value('card_badge_slots', { count: response.availability.slots.length })
                  : undefined
              ].filter(Boolean) as string[]
            }
          ]
        : []
    }

    if (props.toolName === 'get_user_profile') {
      return [
        {
          title: response.name || t.value('card_title_athlete_profile'),
          subtitle: [response.city, response.state, response.country].filter(Boolean).join(', '),
          badges: [
            formatBadgeValue('FTP', response.ftp),
            formatBadgeValue(t.value('label_max_hr'), response.maxHr),
            formatBadgeValue(
              t.value('label_weight'),
              response.weight
                ? formatWeight(response.weight, true, response.weightUnits || 'Kilograms')
                : undefined
            )
          ].filter(Boolean) as string[],
          description: [response.timezone, response.language, response.aiPersona]
            .filter(Boolean)
            .join(' • ')
        }
      ]
    }

    if (props.toolName === 'get_sport_settings') {
      return asArray(response.profiles).map((profile: any) => ({
        id: profile.id,
        title: profile.name || t.value('card_title_sport_profile'),
        subtitle: Array.isArray(profile.sports) ? profile.sports.join(', ') : undefined,
        badges: [
          profile.is_default ? t.value('card_badge_default') : undefined,
          formatBadgeValue('FTP', profile.ftp),
          formatBadgeValue(t.value('label_max_hr'), profile.max_hr),
          formatBadgeValue('LTHR', profile.lthr)
        ].filter(Boolean) as string[],
        description: profile.source
      }))
    }

    if (props.toolName === 'update_sport_settings') {
      return response.profile
        ? [
            {
              id: response.profile.id,
              title: response.profile.name || t.value('card_title_sport_profile_updated'),
              badges: [
                formatBadgeValue('FTP', response.profile.ftp),
                formatBadgeValue(t.value('label_max_hr'), response.profile.max_hr)
              ].filter(Boolean) as string[]
            }
          ]
        : []
    }

    if (props.toolName === 'get_current_time' && payload.value?.active_workout) {
      return [
        {
          id: payload.value.active_workout.id,
          title: payload.value.active_workout.title || t.value('card_title_active_workout'),
          subtitle: payload.value.active_workout.type,
          badges: [
            payload.value.active_workout.startTime || undefined,
            payload.value.active_workout.endTime
              ? t.value('card_badge_ends', { time: payload.value.active_workout.endTime })
              : undefined,
            formatBadgeValue(
              t.value('label_left'),
              payload.value.active_workout.remainingMinutes
                ? `${payload.value.active_workout.remainingMinutes} min`
                : undefined
            )
          ].filter(Boolean) as string[]
        }
      ]
    }

    if (props.toolName === 'perform_calculation' && payload.value?.result !== undefined) {
      return [
        {
          title: String(
            payload.value.expression || props.args?.expression || t.value('card_title_expression')
          ),
          badges: [`= ${payload.value.result}`]
        }
      ]
    }

    if (props.toolName === 'resolve_temporal_reference') {
      return [
        {
          title:
            payload.value?.resolved_date ||
            payload.value?.error ||
            String(
              props.args?.reference || props.args?.base_date || t.value('card_title_temporal')
            ),
          subtitle: props.args?.reference || undefined,
          badges: [
            payload.value?.base_date
              ? t.value('card_badge_base', { date: payload.value.base_date })
              : undefined,
            payload.value?.assumed_time_of_day || undefined
          ].filter(Boolean) as string[],
          description: payload.value?.explanation
        }
      ]
    }

    if (payload.value && typeof payload.value === 'object' && !Array.isArray(payload.value)) {
      const title =
        payload.value.title ||
        payload.value.name ||
        payload.value.category ||
        payload.value.status ||
        formatToolName(props.toolName)

      return [
        {
          title,
          subtitle: formatDateOnly(payload.value.date || payload.value.timestamp),
          description: payload.value.description || payload.value.summary || payload.value.rationale
        }
      ]
    }

    return []
  })

  const detailRows = computed<DetailRow[]>(() => {
    const response = payload.value

    if (props.toolName === 'get_user_profile') {
      return [
        response.height
          ? {
              label: t.value('label_height'),
              value: formatHeight(response.height, response.heightUnits)
            }
          : undefined,
        response.restingHr
          ? { label: t.value('label_resting_hr'), value: `${response.restingHr} bpm` }
          : undefined,
        response.distanceUnits
          ? { label: t.value('label_distance'), value: response.distanceUnits }
          : undefined,
        response.temperatureUnits
          ? { label: t.value('label_temperature'), value: response.temperatureUnits }
          : undefined
      ].filter(Boolean) as DetailRow[]
    }

    if (props.toolName === 'get_current_plan') {
      return [
        response.plan?.week_start
          ? { label: t.value('label_week_start'), value: response.plan.week_start }
          : undefined,
        response.plan?.week_end
          ? { label: t.value('label_week_end'), value: response.plan.week_end }
          : undefined,
        response.plan?.status
          ? { label: t.value('label_status'), value: response.plan.status }
          : undefined,
        response.plan?.model_version
          ? { label: t.value('label_model'), value: response.plan.model_version }
          : undefined
      ].filter(Boolean) as DetailRow[]
    }

    if (props.toolName === 'get_current_time') {
      return [
        response.local_formatted
          ? { label: t.value('label_local'), value: response.local_formatted }
          : undefined,
        response.local_date
          ? { label: t.value('label_date'), value: response.local_date }
          : undefined,
        response.time_of_day
          ? { label: t.value('label_time_of_day'), value: response.time_of_day }
          : undefined
      ].filter(Boolean) as DetailRow[]
    }

    if (props.toolName === 'resolve_temporal_reference') {
      return [
        response.base_date
          ? { label: t.value('label_base_date'), value: response.base_date }
          : undefined,
        response.resolved_date
          ? { label: t.value('label_resolved_date'), value: response.resolved_date }
          : undefined,
        response.assumed_time_of_day
          ? { label: t.value('label_time_hint'), value: response.assumed_time_of_day }
          : undefined
      ].filter(Boolean) as DetailRow[]
    }

    if (props.toolName === 'update_user_profile' && Array.isArray(response.updated_fields)) {
      return response.updated_fields.map((field: string) => ({
        label: t.value('label_updated'),
        value: field
      }))
    }

    return []
  })

  const rawJson = computed(() => {
    const input = props.args || {}

    if (payload.value && typeof payload.value === 'object' && !Array.isArray(payload.value)) {
      const { _system_note, ...rest } = payload.value
      if (Object.keys(input).length > 0) {
        return JSON.stringify({ input, output: rest }, null, 2)
      }
      return JSON.stringify(rest, null, 2)
    }

    if (Object.keys(input).length > 0) {
      return JSON.stringify({ input, output: payload.value ?? null }, null, 2)
    }

    return JSON.stringify(payload.value, null, 2)
  })
</script>

<template>
  <div
    class="my-3 overflow-hidden rounded-lg border"
    :class="
      hasError
        ? 'border-error/25 bg-error/10'
        : isCancelled
          ? 'border-warning/25 bg-warning/10'
          : 'border-default bg-default'
    "
  >
    <button
      :aria-expanded="isExpanded"
      type="button"
      class="flex w-full items-start justify-between gap-3 px-4 py-3 text-left transition hover:bg-muted"
      :class="{ 'border-b border-default': isExpanded }"
      @click="
        () => {
          isExpanded = !isExpanded
        }
      "
    >
      <div class="min-w-0 flex items-start gap-2">
        <UIcon
          :name="
            hasError
              ? 'i-ph-warning-circle-bold'
              : isCancelled
                ? 'i-ph-minus-circle-bold'
                : iconName
          "
          class="mt-0.5 size-5 shrink-0"
          :class="hasError ? 'text-error' : isCancelled ? 'text-warning' : accentClass"
        />
        <div class="min-w-0">
          <p class="truncate text-sm font-semibold text-highlighted">
            {{ formatToolName(toolName) }}
          </p>
          <p
            class="mt-1 text-xs whitespace-pre-wrap break-words"
            :class="hasError ? 'text-error' : isCancelled ? 'text-warning' : 'text-toned'"
          >
            {{ summaryText }}
          </p>
        </div>
      </div>

      <div class="flex items-start gap-2">
        <UBadge
          v-if="status"
          :color="
            hasError
              ? 'error'
              : isCancelled
                ? 'warning'
                : status === 'success'
                  ? 'success'
                  : 'neutral'
          "
          variant="soft"
          size="sm"
          class="shrink-0"
        >
          {{ t(`tool_status_${isCancelled ? 'cancelled' : hasError ? 'error' : status}`) }}
        </UBadge>
        <UIcon
          :name="isExpanded ? 'i-ph-caret-up-bold' : 'i-ph-caret-down-bold'"
          class="mt-0.5 size-4 shrink-0 text-dimmed"
        />
      </div>
    </button>

    <div v-if="isExpanded" class="space-y-4 px-4 py-3">
      <div
        v-if="stats.length > 0"
        class="grid gap-2"
        :class="stats.length > 3 ? 'grid-cols-2 md:grid-cols-3' : 'grid-cols-2 md:grid-cols-4'"
      >
        <div v-for="stat in stats" :key="stat.label">
          <p class="text-xs text-muted">
            {{ stat.label }}
          </p>
          <p class="mt-1 text-sm font-semibold text-highlighted">
            {{ stat.value }}
          </p>
        </div>
      </div>

      <div v-if="items.length > 0" class="divide-y divide-default">
        <div
          v-for="item in items.slice(0, 5)"
          :key="item.id || item.title"
          class="py-3 first:pt-0 last:pb-0"
        >
          <div class="flex items-start justify-between gap-3">
            <div class="min-w-0">
              <p class="truncate text-sm font-medium text-highlighted">
                {{ item.title }}
              </p>
              <p v-if="item.subtitle" class="mt-0.5 text-xs text-muted">
                {{ item.subtitle }}
              </p>
            </div>
          </div>

          <div v-if="item.badges?.length" class="mt-2 flex flex-wrap gap-2">
            <UBadge
              v-for="badge in item.badges"
              :key="badge"
              color="neutral"
              variant="soft"
              size="sm"
            >
              {{ badge }}
            </UBadge>
          </div>

          <p
            v-if="item.description"
            class="mt-2 text-xs whitespace-pre-wrap break-words text-toned"
          >
            {{ item.description }}
          </p>
        </div>

        <p v-if="items.length > 5" class="text-xs text-muted">
          {{ t('card_showing_items', { count: items.length }) }}
        </p>
      </div>

      <div v-if="detailRows.length > 0">
        <div
          v-for="row in detailRows"
          :key="`${row.label}-${row.value}`"
          class="flex items-center justify-between gap-3 py-1 text-sm"
        >
          <span class="text-muted">{{ row.label }}</span>
          <span class="text-right text-highlighted">{{ row.value }}</span>
        </div>
      </div>

      <div class="flex items-center justify-end">
        <button
          :aria-expanded="showRaw"
          type="button"
          class="text-xs font-medium text-muted transition hover:text-default"
          @click="
            () => {
              showRaw = !showRaw
            }
          "
        >
          {{ showRaw ? t('card_raw_hide') : t('card_raw_show') }}
        </button>
      </div>

      <pre
        v-if="showRaw"
        class="max-h-96 max-w-full overflow-x-auto break-all whitespace-pre-wrap rounded-md border border-default bg-muted px-3 py-3 text-xs text-default"
      ><code>{{ rawJson }}</code></pre>
    </div>
  </div>
</template>
