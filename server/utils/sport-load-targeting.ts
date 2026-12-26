import { resolveWorkoutTargeting } from '../../trigger/utils/workout-targeting'

export type LoadRefs = {
  ftp: number
  lthr: number
  maxHr: number
  thresholdPace: number
  hrZones?: any[]
  powerZones?: any[]
  paceZones?: any[]
}

const zonesOf = (value: unknown): any[] => (Array.isArray(value) ? value : [])

/**
 * What the load of a session is calculated with. The zones belong to it: without them, a zone
 * target counts with a generic intensity instead of the athlete's own range.
 */
export function resolveSportLoadTargeting(sportSettings?: any, userFtp?: number | null) {
  const refs: LoadRefs = {
    ftp: Number(sportSettings?.ftp || userFtp || 0),
    lthr: Number(sportSettings?.lthr || 0),
    maxHr: Number(sportSettings?.maxHr || 0),
    thresholdPace: Number(sportSettings?.thresholdPace || 0),
    hrZones: zonesOf(sportSettings?.hrZones),
    powerZones: zonesOf(sportSettings?.powerZones),
    paceZones: zonesOf(sportSettings?.paceZones)
  }
  const { targetPolicy } = resolveWorkoutTargeting(sportSettings || {})
  return {
    refs,
    fallbackOrder: targetPolicy.fallbackOrder as Array<'power' | 'heartRate' | 'pace' | 'rpe'>
  }
}
