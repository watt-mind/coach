import { measuredPower } from '../../shared/power-gaps'
import {
  calculateEfficiencyFactorDecay,
  calculateFatigueSensitivity,
  calculateWPrimeBalance
} from './performance-metrics'
import {
  averageByTime,
  detectSurgesAndFades,
  halfTimeIndex,
  sampleCoverageSeconds
} from './interval-detection'
import { workoutSummaryText } from './workout-summary-text'

type StreamInsightsInput = {
  language?: string | null
  durationSec?: number | null
  elapsedTimeSec?: number | null
  decouplingPct?: number | null
  ftp?: number | null
  wPrime?: number | null
  wBalDepletion?: number | null
  streams?: {
    time?: unknown
    watts?: unknown
    heartrate?: unknown
    cadence?: unknown
    distance?: unknown
    grade?: unknown
    moving?: unknown
    surges?: unknown
    extrasMeta?: unknown
  } | null
}

type StreamInsightsResult = {
  bullets: string[]
  whatItMeans?: string
  nextWorkoutSuggestion?: string
}

const REQUIRED_STREAMS = ['time', 'watts', 'heartrate', 'cadence', 'distance'] as const

function asNumberArray(value: unknown): number[] | null {
  if (!value) return null
  const raw = Array.isArray(value)
    ? value
    : typeof value === 'object' && value !== null && Array.isArray((value as any).data)
      ? (value as any).data
      : null
  if (!raw || raw.length === 0) return null
  if (!raw.every((entry: number) => typeof entry === 'number' && Number.isFinite(entry)))
    return null
  return raw as number[]
}

function asSurges(value: unknown): Array<{ duration: number }> {
  if (!Array.isArray(value)) return []
  return value
    .map((entry) => {
      if (!entry || typeof entry !== 'object') return null
      const duration = (entry as any).duration
      if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0) return null
      return { duration }
    })
    .filter((entry): entry is { duration: number } => Boolean(entry))
}

function round(value: number, decimals: number = 1) {
  const factor = 10 ** decimals
  return Math.round(value * factor) / factor
}

function halfDeltaPercent(stream: number[], minValid: number, time: number[] | null) {
  const seconds = time?.length === stream.length ? sampleCoverageSeconds(time) : stream.map(() => 1)
  const midpoint = halfTimeIndex(seconds)
  if (Math.min(midpoint, stream.length - midpoint) < 30) return null

  const valid = stream.map((v) => (v > minValid ? v : NaN))
  const firstAvg = averageByTime(valid.slice(0, midpoint), seconds.slice(0, midpoint))
  const secondAvg = averageByTime(valid.slice(midpoint), seconds.slice(midpoint))
  if (!firstAvg || !secondAvg || firstAvg <= 0) return null

  return ((secondAvg - firstAvg) / firstAvg) * 100
}

export function buildWorkoutStreamInsights(input: StreamInsightsInput): StreamInsightsResult {
  const say = workoutSummaryText(input.language)
  const bullets: string[] = []
  const streams = input.streams || undefined
  if (!streams) {
    return { bullets: [] }
  }

  const time = asNumberArray(streams?.time)
  const watts = asNumberArray(streams?.watts)
  const hr = asNumberArray(streams?.heartrate)
  const cadence = asNumberArray(streams?.cadence)
  const distance = asNumberArray(streams?.distance)
  const grade = asNumberArray(streams?.grade)
  const moving = streams?.moving

  const requiredMap = { time, watts, heartrate: hr, cadence, distance }
  const missingRequired = REQUIRED_STREAMS.filter((key) => !requiredMap[key])
  const presentRequired = REQUIRED_STREAMS.filter((key) => Boolean(requiredMap[key]))
  if (presentRequired.length === 0) {
    return { bullets: [] }
  }

  if (presentRequired.length === REQUIRED_STREAMS.length) {
    const lengths = REQUIRED_STREAMS.map((key) => requiredMap[key]!.length)
    const equalLength = lengths.every((length) => length === lengths[0])
    if (equalLength) {
      bullets.push(say('aligned', { streams: REQUIRED_STREAMS.join('/'), points: lengths[0]! }))
    } else {
      bullets.push(say('misaligned', { lengths: lengths.join('/') }))
    }
  } else if (presentRequired.length > 0 || missingRequired.length > 0) {
    bullets.push(
      say('streams', {
        present: presentRequired.join('/') || say('none'),
        missing: missingRequired.join('/') || say('none')
      })
    )
  }

  if (!grade) {
    bullets.push(say('no_grade'))
  }
  if (!moving) {
    bullets.push(say('no_moving'))
  }

  const streamSpanSec =
    time && time.length > 1 ? Math.max(0, (time[time.length - 1] || 0) - (time[0] || 0)) : null
  const durationReference = input.elapsedTimeSec || input.durationSec || null
  let hasDurationMismatch = false
  if (durationReference && streamSpanSec && durationReference > 0) {
    const deltaPct = Math.abs(streamSpanSec - durationReference) / durationReference
    if (deltaPct > 0.05) {
      hasDurationMismatch = true
      bullets.push(
        say(input.elapsedTimeSec ? 'span_elapsed' : 'span_duration', {
          span: Math.round(streamSpanSec),
          total: Math.round(durationReference),
          pct: round(deltaPct * 100)
        })
      )
    }
  }

  let efDecayPct: number | null = null
  if (time && watts && hr && time.length === watts.length && time.length === hr.length) {
    const efDecay = calculateEfficiencyFactorDecay(watts, hr, time)
    efDecayPct = efDecay ? efDecay.totalDecay : null
  }
  const fatigue = time && watts && hr ? calculateFatigueSensitivity(watts, hr, time) : null
  const fatigueDecayPct = fatigue ? fatigue.decay : null
  const decouplingPct = typeof input.decouplingPct === 'number' ? input.decouplingPct : null

  if (efDecayPct !== null || fatigueDecayPct !== null || decouplingPct !== null) {
    const parts: string[] = []
    if (efDecayPct !== null) parts.push(say('drift_ef', { pct: round(efDecayPct) }))
    if (decouplingPct !== null) parts.push(say('drift_decoupling', { pct: round(decouplingPct) }))
    if (fatigueDecayPct !== null) parts.push(say('drift_fatigue', { pct: round(fatigueDecayPct) }))
    const tone =
      (efDecayPct !== null && efDecayPct > 10) || (fatigueDecayPct !== null && fatigueDecayPct > 10)
        ? 'drift_strong'
        : (efDecayPct !== null && efDecayPct > 5) ||
            (fatigueDecayPct !== null && fatigueDecayPct > 5)
          ? 'drift_moderate'
          : 'drift_stable'
    bullets.push(say('drift', { values: parts.join(', '), tone: say(tone) }))
  }

  const powerSplit = watts ? halfDeltaPercent(watts, 0, time) : null
  const hrSplit = hr ? halfDeltaPercent(hr, 40, time) : null
  if (powerSplit !== null && hrSplit !== null) {
    const disproportion = hrSplit - powerSplit >= 8 && hrSplit >= 12
    bullets.push(
      say(disproportion ? 'pacing_drift' : 'pacing', {
        power: say.signed(round(powerSplit)),
        hr: say.signed(round(hrSplit))
      })
    )
  }

  let surges = asSurges(streams?.surges)
  if ((!surges || surges.length === 0) && time && watts && input.ftp && input.ftp > 0) {
    surges = detectSurgesAndFades(time, watts, input.ftp)
  }
  const surgeSeconds = surges.reduce((sum, surge) => sum + surge.duration, 0)
  const intensityDuration = durationReference || streamSpanSec || null
  const surgeSecondsPct =
    intensityDuration && intensityDuration > 0 ? (surgeSeconds / intensityDuration) * 100 : null

  let wPrimeDepletionPct: number | null = null
  if (
    typeof input.wBalDepletion === 'number' &&
    input.wBalDepletion > 0 &&
    typeof input.wPrime === 'number' &&
    input.wPrime > 0
  ) {
    wPrimeDepletionPct = (input.wBalDepletion / input.wPrime) * 100
  } else if (time && watts && input.ftp && input.ftp > 0) {
    const capacity = input.wPrime && input.wPrime > 0 ? input.wPrime : 20000
    const wPrimeModel = calculateWPrimeBalance(
      measuredPower({ watts, time, extrasMeta: streams.extrasMeta }),
      time,
      input.ftp,
      capacity
    )
    wPrimeDepletionPct = ((capacity - wPrimeModel.minWPrimeBalance) / capacity) * 100
  }

  if (surges.length > 0 || wPrimeDepletionPct !== null) {
    const highIntensityFrom = input.ftp && input.ftp > 0 ? input.ftp * 1.2 : 300
    const covered = time && time.length === watts?.length ? sampleCoverageSeconds(time) : null
    const highIntensitySeconds = watts
      ? Math.round(
          watts.reduce(
            (sum, value, i) => sum + (value > highIntensityFrom ? (covered?.[i] ?? 1) : 0),
            0
          )
        )
      : null
    const lowAnaerobicDemand =
      surgeSecondsPct !== null &&
      surgeSecondsPct < 1 &&
      wPrimeDepletionPct !== null &&
      wPrimeDepletionPct < 5
    const counts = { surges: surges.length, seconds: Math.round(surgeSeconds) }
    const depletion =
      wPrimeDepletionPct !== null ? `${say.number(round(wPrimeDepletionPct))}%` : say('na')
    bullets.push(
      lowAnaerobicDemand
        ? say('intensity_aerobic', {
            ...counts,
            depletion: round(wPrimeDepletionPct || 0),
            high: highIntensitySeconds ?? 0
          })
        : highIntensitySeconds !== null
          ? say('intensity_high', { ...counts, depletion, high: highIntensitySeconds })
          : say('intensity', { ...counts, depletion })
    )
  }

  const trimmedBullets = bullets.filter(Boolean).slice(0, 5)
  if (!trimmedBullets.length) {
    return { bullets: [] }
  }

  const strongDrift =
    (efDecayPct !== null && efDecayPct > 10) || (fatigueDecayPct !== null && fatigueDecayPct > 10)
  const whatItMeans = say(
    strongDrift ? 'means_drift' : hasDurationMismatch ? 'means_gaps' : 'means_controlled'
  )

  const nextWorkoutSuggestion = say(strongDrift ? 'next_drift' : 'next_steady')

  return {
    bullets: trimmedBullets,
    whatItMeans,
    nextWorkoutSuggestion
  }
}
