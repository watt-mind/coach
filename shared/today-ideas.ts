/** A workout that can be put on today with one tap. */
export interface WorkoutIdea {
  /** `plan`: an open session of a later day. `starter`: for who has nothing to choose from yet. */
  source: 'plan' | 'library' | 'recent' | 'starter'
  /** The planned session, the library session or the latest recording; the sport of a starter. */
  id: string
  title: string
  type: string
  description?: string | null
  category?: string | null
  durationSec: number
  tss: number | null
  workIntensity: number | null
  structuredWorkout?: unknown
  /** The day it is planned for, was last used or was last done. */
  day?: string | null
  /** How often it was done in the last weeks. */
  times?: number
}

export interface TodayIdeas {
  /** What was recorded today without being planned for today. */
  recorded: Array<{
    id: string
    title: string
    type: string | null
    durationSec: number
    endedAt: string
    [load: string]: unknown
  }>
  ideas: WorkoutIdea[]
  /** Why only easy workouts are suggested. */
  easyBecause: 'advice' | 'recovery' | 'yesterday' | null
}

/** Some recordings hold their intensity as 75 instead of 0.75. */
export const shareOfThreshold = (intensity: number | null) =>
  intensity && intensity > 2 ? intensity / 100 : intensity
