import { isDeepStrictEqual } from 'node:util'

const LAST_WORKOUTS_TEMPLATE_ID = '00000000-0000-0000-0000-000000000001'
const CYCLING_ONLY = ['Ride', 'VirtualRide', 'Cycling']

/**
 * System templates are stored rows, and a release does not write them again. The first version of
 * "Last 3 Workouts" read only rides, although it promises the latest workouts of every sport.
 */
export function withCurrentDefinition<
  T extends { id: string; isSystem: boolean; inputConfig: any; outputConfig: any }
>(template: T): T {
  const sources = template.inputConfig?.sources
  if (!template.isSystem || template.id !== LAST_WORKOUTS_TEMPLATE_ID || !Array.isArray(sources)) {
    return template
  }
  const isCyclingOnly = (source: any) =>
    source.entity === 'workout' && isDeepStrictEqual(source.filter?.type, CYCLING_ONLY)
  if (!sources.some(isCyclingOnly)) return template

  return {
    ...template,
    inputConfig: {
      ...template.inputConfig,
      sources: sources.map((source: any) => {
        if (isCyclingOnly(source)) return { ...source, filter: undefined }
        return source.entity === 'sport_settings' ? { ...source, activityType: undefined } : source
      })
    },
    outputConfig: {
      ...template.outputConfig,
      promptTemplate: String(template.outputConfig?.promptTemplate ?? '')
        .replace('supportive cycling coach', 'supportive endurance coach')
        .replace('Last 3 Cycling Sessions', 'Last 3 Sessions')
        .replace(
          '**Power Consistency**: How does power output compare across workouts?',
          '**Output Consistency**: How do power or pace compare across similar workouts?'
        )
    }
  }
}
