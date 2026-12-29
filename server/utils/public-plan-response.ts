import { toSafeLinkUrl } from '../../shared/safe-url'
import { isPlanFullyPublic } from '../../shared/public-plans'
import { canViewPublicPage, resolveCoachPublicProfile } from './public-presence'
import { planWeekday } from './plans/template-dates'
import { sanitizePublicPlanWorkout } from './share-response'

function sortWeeks(weeks: any[]) {
  return [...(weeks || [])].sort((a, b) => a.weekNumber - b.weekNumber)
}

function sortBlocks(blocks: any[]) {
  return [...(blocks || [])].sort((a, b) => a.order - b.order)
}

function sortWorkouts(workouts: any[]) {
  return [...(workouts || [])].sort((a, b) => a.dayIndex - b.dayIndex)
}

/**
 * In a plan on the calendar the date tells the weekday. A template has only the weekday: its date is
 * a placeholder, so none is given.
 */
function withWeekdays(plan: any, workouts: any[]) {
  return workouts.map((workout) => ({
    ...workout,
    dayIndex: planWeekday(plan, workout),
    ...(plan.isTemplate === true ? { date: null } : {})
  }))
}

function flattenWeeks(plan: any) {
  return sortBlocks(plan.blocks || []).flatMap((block) =>
    sortWeeks(block.weeks || []).map((week) => ({
      ...week,
      blockName: block.name,
      blockType: block.type
    }))
  )
}

export function getPlanLengthWeeks(plan: any) {
  return (plan.blocks || []).reduce(
    (sum: number, block: any) => sum + (block._count?.weeks ?? block.weeks?.length ?? 0),
    0
  )
}

export function getPublicAuthorSummary(user: any) {
  const coachProfile = resolveCoachPublicProfile(user || {})
  // Profile details and the link to the coach page are only given while visitors can open it.
  const hasPublicPage = Boolean(user?.coachProfileEnabled) && canViewPublicPage(user)
  return {
    slug: (hasPublicPage && (coachProfile.settings.slug || user.publicAuthorSlug)) || null,
    displayName:
      coachProfile.settings.displayName ||
      user.publicDisplayName ||
      user.name ||
      'Coach Watts Author',
    bio: (hasPublicPage && (coachProfile.settings.bio || user.publicBio)) || null,
    location: (hasPublicPage && (coachProfile.settings.location || user.publicLocation)) || null,
    websiteUrl: hasPublicPage
      ? toSafeLinkUrl(coachProfile.settings.websiteUrl || user.publicWebsiteUrl)
      : null,
    coachingBrand: coachProfile.settings.coachingBrand || user.publicCoachingBrand || null,
    socialLinks: (hasPublicPage
      ? coachProfile.settings.socialLinks ||
        (Array.isArray(user.publicSocialLinks) ? user.publicSocialLinks : [])
      : []
    ).filter((link: any) => toSafeLinkUrl(link?.url)),
    image: user.image || null
  }
}

export function buildPublicPlanSummary(plan: any, author = getPublicAuthorSummary(plan.user)) {
  return {
    id: plan.id,
    slug: plan.slug,
    name: plan.name,
    publicHeadline: plan.publicHeadline,
    publicDescription: plan.publicDescription,
    primarySport: plan.primarySport,
    sportSubtype: plan.sportSubtype,
    skillLevel: plan.skillLevel,
    planLanguage: plan.planLanguage,
    daysPerWeek: plan.daysPerWeek,
    weeklyVolumeBand: plan.weeklyVolumeBand,
    goalLabel: plan.goalLabel,
    difficulty: plan.difficulty,
    accessState: plan.accessState,
    visibility: plan.visibility,
    isFeatured: Boolean(plan.isFeatured),
    lengthWeeks: getPlanLengthWeeks(plan),
    equipmentTags: plan.equipmentTags || [],
    updatedAt: plan.updatedAt,
    createdAt: plan.createdAt,
    author
  }
}

export function buildPublicPlanDetail(plan: any, accessMode: 'preview' | 'full' = 'preview') {
  const summary = buildPublicPlanSummary(plan)
  const sampleWeekIdSet = new Set((plan.sampleWeeks || []).map((entry: any) => entry.weekId))
  const fullPublicAccess = isPlanFullyPublic(plan)
  const fullAccess = accessMode === 'full' || fullPublicAccess

  const blocks = sortBlocks(plan.blocks || [])
    .map((block) => ({
      ...block,
      weeks: sortWeeks(block.weeks || [])
        .filter((week) => fullAccess || sampleWeekIdSet.has(week.id))
        .map((week) => ({
          ...week,
          workouts: sortWorkouts(withWeekdays(plan, week.workouts || [])).map((workout) =>
            sanitizePublicPlanWorkout({ ...workout, shareToken: undefined })
          )
        }))
    }))
    .filter((block) => block.weeks.length > 0 || fullAccess)

  return {
    ...summary,
    startDate: plan.startDate ?? null,
    description: plan.description,
    methodology: plan.methodology,
    whoItsFor: plan.whoItsFor,
    faq: plan.faq,
    extraContent: plan.extraContent,
    goal: plan.goal ? { title: plan.goal.title } : null,
    blocks,
    sampleWeekIds: [...sampleWeekIdSet],
    fullAccess,
    previewMode: !fullAccess,
    privateShareEligible:
      plan.visibility === 'PRIVATE' ||
      plan.accessState === 'RESTRICTED' ||
      plan.accessState === 'PRIVATE'
  }
}

export function buildFeaturedPublicPlanPreview(
  plan: any,
  options?: { highlightWeekId?: string | null; coachNote?: string | null; order?: number }
) {
  const summary = buildPublicPlanSummary(plan)
  const allWeeks = flattenWeeks(plan).map((week) => ({
    ...week,
    workouts: sortWorkouts(withWeekdays(plan, week.workouts || []))
  }))
  const lengthWeeks = allWeeks.length || summary.lengthWeeks || 1
  const sampleWeekIdSet = new Set((plan.sampleWeeks || []).map((entry: any) => entry.weekId))

  const sampleWeeksSource = allWeeks.filter((week) => sampleWeekIdSet.has(week.id))
  const fallbackWeeks = [
    allWeeks[0],
    allWeeks[Math.floor(allWeeks.length / 2)],
    allWeeks[allWeeks.length - 1]
  ]
    .filter(Boolean)
    .filter(
      (week, index, weeks) => weeks.findIndex((candidate) => candidate.id === week.id) === index
    )

  // Only fully public plans may show weeks the author did not pick as samples.
  const canUseFallback = !sampleWeeksSource.length && isPlanFullyPublic(plan)

  const sampleWeeks = (canUseFallback ? fallbackWeeks : sampleWeeksSource)
    .slice(0, 3)
    .map((week) => ({
      id: week.id,
      weekNumber: week.weekNumber,
      focus: week.focus,
      blockName: week.blockName,
      workouts: week.workouts.map((workout: any) => ({
        id: workout.id,
        title: workout.title,
        type: workout.type,
        dayIndex: workout.dayIndex,
        durationSec: workout.durationSec || 0,
        tss: workout.tss || 0
      }))
    }))

  const highlightedSampleWeekId =
    sampleWeeks.find((week) => week.id === options?.highlightWeekId)?.id ||
    sampleWeeks[0]?.id ||
    null

  const weeklyDurations = allWeeks.map((week) => ({
    weekNumber: week.weekNumber,
    durationHours:
      week.workouts.reduce((sum: number, workout: any) => sum + (workout.durationSec || 0), 0) /
      3600
  }))

  const allWorkouts = allWeeks.flatMap((week) => week.workouts || [])
  const totalDurationSec = allWorkouts.reduce(
    (sum: number, workout: any) => sum + (workout.durationSec || 0),
    0
  )
  const longestWorkoutSec = allWorkouts.reduce(
    (longest: number, workout: any) => Math.max(longest, workout.durationSec || 0),
    0
  )

  const activityBreakdownMap = new Map<string, { count: number; longestWorkoutSec: number }>()
  for (const workout of allWorkouts) {
    const type = workout.type || 'Workout'
    const current = activityBreakdownMap.get(type) || { count: 0, longestWorkoutSec: 0 }
    current.count += 1
    current.longestWorkoutSec = Math.max(current.longestWorkoutSec, workout.durationSec || 0)
    activityBreakdownMap.set(type, current)
  }

  const activityBreakdown = [...activityBreakdownMap.entries()]
    .map(([type, value]) => ({
      type,
      averageCountPerWeek: value.count / lengthWeeks,
      longestWorkoutSec: value.longestWorkoutSec
    }))
    .sort((a, b) => b.averageCountPerWeek - a.averageCountPerWeek)

  return {
    ...summary,
    methodology: plan.methodology,
    whoItsFor: plan.whoItsFor,
    coachNote: options?.coachNote || null,
    order: options?.order ?? 0,
    highlightedSampleWeekId,
    sampleWeeks,
    stats: {
      workoutsPerWeek: allWorkouts.length / lengthWeeks,
      weeklyAverageDurationSec: totalDurationSec / lengthWeeks,
      longestWorkoutSec,
      weeklyDurations,
      activityBreakdown
    }
  }
}
