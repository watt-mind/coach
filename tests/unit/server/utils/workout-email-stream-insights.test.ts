import { describe, expect, it } from 'vitest'
import { buildWorkoutStreamInsights } from '../../../../server/utils/workout-email-stream-insights'

describe('workout email stream insights', () => {
  it('builds high-value bullets when stream data is complete', () => {
    const points = 3678
    const time = Array.from({ length: points }, (_, i) => i)
    const watts = Array.from({ length: points }, (_, i) => (i < points / 2 ? 180 : 186))
    const heartrate = Array.from({ length: points }, (_, i) => (i < points / 2 ? 115 : 138))
    const cadence = Array.from({ length: points }, (_, i) => (i % 20 === 0 ? 88 : 90))
    const distance = Array.from({ length: points }, (_, i) => i * 8.5)

    const result = buildWorkoutStreamInsights({
      durationSec: 3200,
      decouplingPct: 4.3,
      ftp: 250,
      wPrime: 20000,
      streams: {
        time,
        watts,
        heartrate,
        cadence,
        distance
      }
    })

    // Only what helps the athlete: the state of the recording shows in what the numbers mean
    expect(result.bullets.map((bullet) => bullet.split(':')[0])).toEqual([
      'Heart rate drift',
      'Pacing',
      'Intensity'
    ])
    expect(result.bullets.length).toBeLessThanOrEqual(5)
    expect(result.whatItMeans).toBeTruthy()
    expect(result.nextWorkoutSuggestion).toBeTruthy()
  })

  it('does not call a session without power stable when its decoupling is high', () => {
    const time = Array.from({ length: 1200 }, (_, i) => i)
    const streams = { time, heartrate: time.map(() => 140) }

    const high = buildWorkoutStreamInsights({ decouplingPct: 15, streams })
    const low = buildWorkoutStreamInsights({ decouplingPct: 3, streams })

    expect(high.bullets.join(' ')).toContain('strong drift')
    expect(high.whatItMeans).not.toBe(low.whatItMeans)
    expect(low.bullets.join(' ')).toContain('(stable)')
  })

  it('says what a session was like only when its power shows it', () => {
    const time = Array.from({ length: 3600 }, (_, i) => i)
    // 90 seconds well above the threshold, every five minutes
    const intervals = time.map((t) => (t % 300 < 90 ? 340 : 130))
    const meaning = (watts: number[] | undefined) =>
      buildWorkoutStreamInsights({
        ftp: 250,
        wPrime: 20000,
        decouplingPct: 2,
        streams: { time, watts, heartrate: time.map(() => 140) }
      })

    expect(meaning(intervals).whatItMeans).toContain('several hard efforts')
    expect(meaning(intervals).bullets.join(' ')).not.toContain('drift')
    expect(meaning(intervals).nextWorkoutSuggestion).toContain('before you go hard again')
    expect(meaning(time.map(() => 170)).whatItMeans).toContain('controlled aerobic session')
    expect(meaning(undefined).whatItMeans).toBeUndefined()
  })

  it('splits the session in halves of time, not of samples', () => {
    // Every second in the first 10 minutes, then every 5 s: 100 W, and 200 W from half time
    const time = [
      ...Array.from({ length: 600 }, (_, i) => i),
      ...Array.from({ length: 600 }, (_, i) => 600 + i * 5)
    ]
    const { bullets } = buildWorkoutStreamInsights({
      streams: {
        time,
        watts: time.map((t) => (t < 1800 ? 100 : 200)),
        heartrate: time.map((t) => (t < 1800 ? 120 : 150))
      }
    })
    expect(bullets.join(' ')).toContain('power +100% and heart rate +25% in the second half')
  })

  it('returns no insights when streams are missing', () => {
    const result = buildWorkoutStreamInsights({
      durationSec: 3600,
      streams: undefined
    })

    expect(result.bullets).toEqual([])
    expect(result.whatItMeans).toBeUndefined()
    expect(result.nextWorkoutSuggestion).toBeUndefined()
  })
})
