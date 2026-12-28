import { useTranslate } from '@tolgee/vue'
import { currentDateLocale } from '~/utils/date-locale'

/**
 * Translation keys of the chart series and categories the analytics API names in English.
 * The datasets carry no key or id, so the English text is the lookup.
 */
const SERIES_KEYS: Record<string, string> = {
  'Training Days': 'series_training_days',
  '4 Week Avg': 'series_4_week_avg',
  'Aerobic Decoupling': 'series_aerobic_decoupling',
  'Current Block': 'series_current_block',
  'Prior Block': 'series_prior_block',
  'Completion Rate': 'series_completion_rate',
  'Planned TSS': 'series_planned_tss',
  'Planned Hours': 'series_planned_hours',
  'Completed TSS': 'series_completed_tss',
  'Completed Hours': 'series_completed_hours',
  Systolic: 'series_systolic',
  Diastolic: 'series_diastolic',
  'Resting HR': 'series_resting_hr',
  'Carbs Delta': 'series_carbs_delta',
  'Protein Delta': 'series_protein_delta',
  'Fat Delta': 'series_fat_delta',
  'Best Power': 'series_best_power',
  'Adherence %': 'series_adherence_pct',
  'Team Average': 'series_team_average',
  'Squad Average': 'series_squad_average',
  Hours: 'series_hours',
  Sessions: 'series_sessions',
  'Completed Sessions': 'series_completed_sessions',
  'Hours Above Threshold': 'series_hours_above_threshold',
  'HRV vs Recovery': 'series_hrv_vs_recovery',
  'Sleep vs Recovery': 'series_sleep_vs_recovery',
  'Readiness vs Performance': 'series_readiness_vs_performance',
  'Wellness vs Load': 'series_wellness_vs_load',
  'Mean Maximal Power': 'series_mean_maximal_power',
  'Avg Power': 'series_avg_power',
  'Avg HR': 'series_avg_hr',
  'Surge Power': 'series_surge_power',
  'Recovery Cost': 'series_recovery_cost',
  '% of Time': 'series_pct_of_time',
  'Session Signature': 'series_session_signature',
  'First Half': 'series_first_half',
  'Second Half': 'series_second_half',
  Pedaling: 'series_pedaling',
  Coasting: 'series_coasting',
  Control: 'series_control',
  Durability: 'series_durability',
  Efficiency: 'series_efficiency',
  Punch: 'series_punch',
  Recovery: 'series_recovery',
  Depleted: 'series_depleted',
  'Danger zone': 'series_danger_zone',
  'Training Load': 'series_training_load',
  Duration: 'series_duration',
  'Elapsed Time': 'series_elapsed_time',
  Distance: 'series_distance',
  'Average Power': 'series_average_power',
  'Normalized Power': 'series_normalized_power',
  'Average HR': 'series_average_hr',
  Calories: 'series_calories',
  Intensity: 'series_intensity',
  Kilojoules: 'series_kilojoules',
  'Efficiency Factor': 'series_efficiency_factor',
  Decoupling: 'series_decoupling',
  'Power / HR Ratio': 'series_power_hr_ratio',
  'Variability Index': 'series_variability_index',
  'HR Load': 'series_hr_load',
  'Work Above FTP': 'series_work_above_ftp',
  Watts: 'series_watts',
  Heartrate: 'series_heartrate',
  Cadence: 'series_cadence',
  Velocity: 'series_velocity',
  Altitude: 'series_altitude',
  Grade: 'series_grade',
  Torque: 'series_torque',
  'W Balance': 'series_w_balance',
  'Power Hr Ratio': 'series_power_hr_ratio_stream',
  'Sleep Duration': 'series_sleep_duration',
  'Sleep Score': 'series_sleep_score',
  'Recovery Score': 'series_recovery_score',
  Readiness: 'series_readiness',
  Weight: 'series_weight',
  'Fitness (CTL)': 'series_fitness_ctl',
  'Fatigue (ATL)': 'series_fatigue_atl',
  'Form (TSB)': 'series_form_tsb',
  'Calories Goal': 'series_calories_goal',
  Carbs: 'series_carbs',
  'Carbs Goal': 'series_carbs_goal',
  Protein: 'series_protein',
  'Protein Goal': 'series_protein_goal',
  Fat: 'series_fat',
  'Fat Goal': 'series_fat_goal',
  Fiber: 'series_fiber',
  Sugar: 'series_sugar',
  Water: 'series_water',
  'Overall Score': 'series_overall_score',
  'Macro Balance Score': 'series_macro_balance_score',
  'Quality Score': 'series_quality_score',
  'Adherence Score': 'series_adherence_score',
  'Hydration Score': 'series_hydration_score',
  'Starting Glycogen': 'series_starting_glycogen',
  'Ending Glycogen': 'series_ending_glycogen',
  'Starting Fluid Deficit': 'series_starting_fluid_deficit',
  'Ending Fluid Deficit': 'series_ending_fluid_deficit'
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** Names that carry a number. */
const NUMBERED: Array<[RegExp, string]> = [
  [/^Athlete (\d+)$/, 'series_athlete_n'],
  [/^Best (\d+) min Power$/, 'series_best_n_min_power'],
  [/^Surge (\d+)$/, 'series_surge_n'],
  [/^Lap (\d+)$/, 'series_lap_n']
]

/** Keys of the builder fields, by the field key of `/api/analytics/fields`. */
const FIELD_KEYS: Record<string, string> = {
  durationSec: 'series_duration',
  averageWatts: 'series_avg_power',
  averageHr: 'series_avg_hr',
  distanceMeters: 'series_distance',
  intensity: 'series_intensity',
  calories: 'series_calories',
  restingHr: 'series_resting_hr',
  sleepHours: 'series_sleep_duration',
  sleepScore: 'series_sleep_score',
  recoveryScore: 'series_recovery_score',
  weight: 'series_weight',
  ctl: 'series_fitness_ctl',
  atl: 'series_fatigue_atl',
  tsb: 'series_form_tsb',
  caloriesGoal: 'series_calories_goal',
  carbs: 'series_carbs',
  carbsGoal: 'series_carbs_goal',
  protein: 'series_protein',
  proteinGoal: 'series_protein_goal',
  fat: 'series_fat',
  fatGoal: 'series_fat_goal',
  fiber: 'series_fiber',
  sugar: 'series_sugar',
  waterMl: 'series_water',
  overallScore: 'series_overall_score',
  macroBalanceScore: 'series_macro_balance_score',
  qualityScore: 'series_quality_score',
  adherenceScore: 'series_adherence_score',
  hydrationScore: 'series_hydration_score',
  startingGlycogenPercentage: 'series_starting_glycogen',
  endingGlycogenPercentage: 'series_ending_glycogen',
  startingFluidDeficit: 'series_starting_fluid_deficit',
  endingFluidDeficit: 'series_ending_fluid_deficit'
}

export function useSeriesText() {
  const { t } = useTranslate('analytics')

  /** The API writes the day of a workout as `Mar 3`. */
  const day = (text: string) => {
    const [, name = '', dayOfMonth] = /^([A-Z][a-z]{2}) (\d{1,2})$/.exec(text) ?? []
    const month = MONTHS.indexOf(name)
    if (month < 0) return text
    // A leap year, so that Feb 29 stays in February
    return new Date(Date.UTC(2024, month, Number(dayOfMonth))).toLocaleDateString(
      currentDateLocale().code,
      { month: 'short', day: 'numeric', timeZone: 'UTC' }
    )
  }

  const translate = (key: string, fallback: string, params?: Record<string, string>) => {
    const translated = t.value(key, params)
    return translated && translated !== key ? translated : fallback
  }

  const known = (text: string): string => {
    const key = Object.hasOwn(SERIES_KEYS, text) ? SERIES_KEYS[text] : undefined
    if (key) return translate(key, text)
    for (const [pattern, numberedKey] of NUMBERED) {
      const n = pattern.exec(text)?.[1]
      if (n) return translate(numberedKey, text, { n })
    }
    return text
  }

  /** Shown text of a series or category. Names of athletes and workouts stay as sent. */
  const seriesText = (label: string) => {
    if (!label) return label
    const parts = label.split(' · ')
    if (parts.length === 1) return known(label)

    const [first = '', ...rest] = parts
    // `30s Avg · Watts`
    if (first === '30s Avg') {
      const field = known(rest.join(' · '))
      return translate('series_30s_avg_field', label, { field })
    }
    // `Watts · Mar 3 · workout · athlete`
    if (parts.length >= 4) {
      return [known(first), day(rest[0]!), ...rest.slice(1)].join(' · ')
    }
    // `Mar 3 · workout · athlete`
    if (parts.length === 3) return [day(first), ...rest].join(' · ')
    // `athlete · Average Power`
    if (parts.length === 2) return `${first} · ${known(rest[0]!)}`
    return label
  }

  /** Shown label of a builder field. Custom fields keep the name the user gave them. */
  const fieldText = (field: { key: string; label: string }) => {
    const key = Object.hasOwn(FIELD_KEYS, field.key) ? FIELD_KEYS[field.key] : undefined
    return key ? translate(key, field.label) : field.label
  }

  return { seriesText, fieldText }
}
