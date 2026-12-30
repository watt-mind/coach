import type { Prisma } from '@prisma/client'
import { formatDateUTC } from '../date'

export const TRAINING_WEEK_IDENTITY = {
  id: true,
  startDate: true,
  endDate: true,
  block: { select: { trainingPlanId: true } }
} satisfies Prisma.TrainingWeekSelect

type WeekDates = { id: string; startDate: Date; endDate: Date }

/** What the athlete knows a plan week by. A changed plan can move a week, which keeps its ID. */
export const describeTrainingWeek = (
  week: Prisma.TrainingWeekGetPayload<{ select: typeof TRAINING_WEEK_IDENTITY }>
) => [
  week.id,
  week.block.trainingPlanId,
  formatDateUTC(week.startDate),
  formatDateUTC(week.endDate)
]

export const isSameTrainingWeek = (a: WeekDates | null, b: WeekDates) =>
  a?.id === b.id &&
  formatDateUTC(a.startDate) === formatDateUTC(b.startDate) &&
  formatDateUTC(a.endDate) === formatDateUTC(b.endDate)
