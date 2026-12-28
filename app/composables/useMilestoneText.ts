import { useTranslate } from '@tolgee/vue'
import { parseSportRecordType } from '#shared/personal-best-types'
import type { CalendarActivity } from '~/types/calendar'

const clock = (seconds: number) => {
  const total = Math.round(seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const rest = String(total % 60).padStart(2, '0')
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`
}

/** The calendar API writes these titles in English and with raw codes such as `POWER_5S`. */
export function useMilestoneText() {
  const { t } = useTranslate('activities')
  const { units, elevationValue, elevationUnit } = useDistanceUnits()

  const RUN_DISTANCES: Record<string, string> = { '1MI': '1 mi' }

  function runDistance(code: string) {
    if (code === 'HM') return t.value('milestone_half_marathon')
    if (code === 'MARATHON') return t.value('milestone_marathon')
    return (
      RUN_DISTANCES[code] ||
      code.replace(/^(\d+)(K|M)$/, (_, n, unit) => `${n} ${unit === 'K' ? 'km' : 'm'}`)
    )
  }

  function powerDuration(code: string) {
    return code
      .replace(/^(\d+)S$/, '$1 s')
      .replace(/^(\d+)M$/, '$1 min')
      .replace(/^(\d+)H$/, '$1 h')
  }

  function milestoneLabel(milestone: CalendarActivity): string | null {
    const metric = milestone.metric || ''
    if (milestone.source === 'pb') {
      const record = parseSportRecordType(metric)
      if (record) {
        const suffix = {
          CYCLE: '',
          RUN: '_run',
          WHEELCHAIR: '_wheelchair',
          HANDCYCLE: '_handcycle',
          OTHER: '_other'
        }[record.sport]
        if (record.baseType === 'ELEVATION_GAIN') return t.value(`milestone_climb${suffix}`)
        const duration = powerDuration(record.baseType.slice(6))
        return t.value(`milestone_power${suffix}`, { duration })
      }
      if (metric.startsWith('RUN_'))
        return t.value('milestone_run', { distance: runDistance(metric.slice(4)) })
      return null
    }
    if (milestone.source === 'threshold') {
      const names: Record<string, string> = {
        FTP: 'FTP',
        LTHR: 'LTHR',
        MAX_HR: t.value('milestone_max_hr'),
        THRESHOLD_PACE: t.value('milestone_threshold_pace')
      }
      const name = names[metric]
      return name ? [milestone.sportProfileName, name].filter(Boolean).join(' ') : null
    }
    return null
  }

  function milestoneValue(milestone: CalendarActivity, value: number | null | undefined): string {
    if (value === null || value === undefined) return ''
    const metric = milestone.metric || ''
    if (parseSportRecordType(metric)?.baseType === 'ELEVATION_GAIN')
      return `${formatNumber(elevationValue(value))} ${elevationUnit.value}`
    if (metric === 'THRESHOLD_PACE') return formatPace(value, units.value)
    if (metric.includes('HR')) return `${Math.round(value)} bpm`
    if (metric === 'FTP') return `${Math.round(value)} W`
    const unit = (milestone.unit || '').trim()
    if (unit.toLowerCase() === 's') return clock(value)
    return `${formatNumber(value, 1, { trimZeros: true })} ${unit}`.trim()
  }

  function milestoneTitle(milestone: CalendarActivity): string {
    const label = milestoneLabel(milestone)
    if (!label || milestone.value === null || milestone.value === undefined) return milestone.title
    return `${label}: ${milestoneValue(milestone, milestone.value)}`
  }

  return { milestoneLabel, milestoneValue, milestoneTitle }
}
