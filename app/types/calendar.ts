export interface CalendarActivity {
  id: string
  title: string
  date: string // ISO date string
  dateKey?: string // Athlete-timezone YYYY-MM-DD key matching daySummaries
  startTime?: string | null
  type?: string
  source:
    | 'completed'
    | 'planned'
    | 'note'
    | 'wellness'
    | 'nutrition'
    | 'event'
    | 'goal'
    | 'threshold'
    | 'pb'
  status: 'completed' | 'planned' | 'skipped' | 'missed' | 'completed_plan' | 'note' | 'active'

  // Metric-specific
  metric?: string
  value?: number
  oldValue?: number
  unit?: string
  sportProfileName?: string
  priority?: string
  description?: string

  // Normalized metrics
  duration?: number // seconds
  distance?: number // meters
  tss?: number
  tssEdited?: boolean
  intensity?: number // 0-1+

  // Note specific
  category?: string
  isWeeklyNote?: boolean
  endDate?: string // ISO date string for range end
  displayEndDate?: string | null

  // Completed specific
  rpe?: number
  feel?: number
  averageHr?: number | null // Average heart rate in BPM
  averageWatts?: number | null // Average power in Watts
  plannedWorkoutId?: string | null
  /** Another activity completes the same planned workout. */
  sharesPlan?: boolean
  trimp?: number
  trainingLoad?: number
  hrLoad?: number | null
  sessionRpe?: number
  normalizedPower?: number
  weightedAvgWatts?: number
  kilojoules?: number
  calories?: number
  elapsedTime?: number
  deviceName?: string
  commute?: boolean
  isPrivate?: boolean
  gearId?: string
  hasStreams?: boolean

  // Planned specific
  /** An activity outside the loaded days completed it, and counts on its own day. */
  isDoneElsewhere?: boolean
  plannedDuration?: number
  plannedDistance?: number
  plannedTss?: number
  linkedPlannedWorkout?: {
    id: string
    date?: string
    title: string
    duration?: number
    durationSec?: number
    distance?: number
    tss?: number
    type?: string
    category?: string | null
    structuredWorkout?: any
    completed?: boolean
    completionStatus?: string | null
    lastGenerationSettingsSnapshot?: any
    createdFromSettingsSnapshot?: any
  } | null
  structuredWorkout?: any | null
  lastGenerationSettingsSnapshot?: any
  createdFromSettingsSnapshot?: any

  // Training Load
  ctl?: number | null // Chronic Training Load (Fitness)
  atl?: number | null // Acute Training Load (Fatigue)

  // Nutrition Data
  nutrition?: {
    calories?: number | null
    protein?: number | null
    carbs?: number | null
    fat?: number | null
    caloriesGoal?: number | null
    proteinGoal?: number | null
    carbsGoal?: number | null
    fatGoal?: number | null
    isEstimate?: boolean
  } | null

  // Wellness Data
  wellness?: {
    hrv?: number | null // Heart Rate Variability (ms)
    restingHr?: number | null // Resting heart rate
    sleepScore?: number | null // Sleep score 0-100
    hoursSlept?: number | null // Hours slept
    recoveryScore?: number | null // Recovery score 0-100
    weight?: number | null // Weight in kg
  } | null

  // UI helpers
  color?: string
  icon?: string
}

export interface CalendarDay {
  date: string
  activities: CalendarActivity[]
  summary?: {
    totalDuration: number
    totalDistance: number
    totalTss: number
  }
}

export interface CalendarWeek {
  startDate: string
  endDate: string
  days: CalendarDay[]
  summary: {
    totalDuration: number
    totalDistance: number
    totalTss: number
    plannedDuration?: number
    plannedTss?: number
  }
}
