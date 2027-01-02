import { buildHrZonesFromThreshold, buildPowerZonesFromFtp } from '../../../shared/sport-zones'
import type {
  WorkoutEmailInput,
  WorkoutEmailSession
} from '../../../server/utils/workout-email-report'

/** Made-up athletes and sessions, to look at the emails after a workout and to test them. */

const DAY = 24 * 60 * 60 * 1000
const now = new Date('2027-01-05T17:30:00Z')
const daysAgo = (days: number) => new Date(now.getTime() - days * DAY)

/** Repeatable noise, so that every rendering shows the same pictures. */
function noise(seed: number) {
  let state = seed
  return () => {
    state = (state * 16807) % 2147483647
    return state / 2147483647 - 0.5
  }
}

type Block = [seconds: number, value: number]

function record(
  blocks: Block[],
  {
    seed = 7,
    jitter = 0.12,
    hr
  }: { seed?: number; jitter?: number; hr: (share: number, at: number) => number }
) {
  const random = noise(seed)
  const time: number[] = []
  const values: number[] = []
  const heartrate: number[] = []
  let pulse = 95
  for (const [seconds, value] of blocks) {
    for (let second = 0; second < seconds; second++) {
      const at = time.length
      time.push(at)
      values.push(Math.round(value * (1 + random() * jitter)))
      pulse += (hr(value, at) - pulse) / 40
      heartrate.push(Math.round(pulse + random() * 2))
    }
  }
  return { time, values, heartrate }
}

const ride = (
  days: number,
  minutes: number,
  load: number,
  watts: number,
  hr: number,
  km = minutes * 0.5
): WorkoutEmailSession => ({
  date: daysAgo(days),
  type: 'Ride',
  durationSec: minutes * 60,
  distanceMeters: km * 1000,
  averageWatts: watts,
  normalizedPower: Math.round(watts * 1.06),
  averageHr: hr,
  load
})

const run = (days: number, km: number, secondsPerKm: number, hr: number): WorkoutEmailSession => ({
  date: daysAgo(days),
  type: 'Run',
  durationSec: Math.round(km * secondsPerKm),
  distanceMeters: km * 1000,
  averageHr: hr,
  elevationGain: 40,
  load: Math.round(km * 6)
})

interface Example {
  name: string
  title: string
  input: WorkoutEmailInput
}

function intervals(): Example {
  const ftp = 265
  const pulse = (watts: number) => 88 + watts * 0.3
  const { time, values, heartrate } = record(
    [
      [900, 165],
      [480, 268],
      [240, 120],
      [480, 271],
      [240, 118],
      [480, 274],
      [240, 121],
      [480, 281],
      [780, 130]
    ],
    { hr: pulse }
  )
  return {
    name: 'Mara',
    title: '4 × 8 min threshold',
    input: {
      language: 'en',
      timezone: 'Europe/Berlin',
      workout: {
        date: now,
        type: 'Ride',
        durationSec: 4320,
        distanceMeters: 36400,
        elevationGain: 410,
        averageWatts: 197,
        normalizedPower: 226,
        averageHr: 147,
        load: 87
      },
      streams: { time, watts: values, heartrate },
      powerZones: buildPowerZonesFromFtp(ftp),
      hrZones: buildHrZonesFromThreshold(168, 186),
      ftp,
      lthr: 168,
      efforts: [268, 271, 274, 281].map((watts, index) => ({
        seconds: 480,
        watts,
        heartRate: 164 + index * 2
      })),
      history: [
        ride(2, 90, 62, 168, 134),
        ride(4, 60, 71, 190, 146),
        ride(6, 120, 88, 172, 137),
        ride(9, 60, 65, 188, 145),
        ride(11, 90, 60, 166, 134),
        ride(13, 150, 104, 170, 138),
        ride(16, 60, 68, 189, 146),
        ride(18, 75, 52, 165, 133),
        ride(20, 150, 101, 169, 138),
        ride(23, 60, 63, 185, 146),
        ride(25, 90, 58, 163, 134),
        ride(27, 130, 92, 168, 138)
      ],
      plan: { durationSec: 4500, load: 85 },
      next: { title: 'Easy spin', inDays: 1, weekday: 'Wednesday', durationSec: 3000, load: 32 },
      event: { title: 'Lake Loop Gran Fondo', inDays: 47 },
      fitness: { ctl: 58, atl: 71 }
    }
  }
}

function easyRun(): Example {
  const { time, values, heartrate } = record(
    [
      [3000, 312],
      [3100, 320],
      [1200, 330]
    ],
    { jitter: 0.06, seed: 21, hr: (speed, at) => 128 + speed * 0.04 + at * 0.0008 }
  )
  let meters = 0
  const distance = values.map((value) => Math.round((meters += value / 100) * 10) / 10)
  return {
    name: 'Jonas',
    title: 'Long run by the river',
    input: {
      language: 'en',
      timezone: 'Europe/Berlin',
      workout: {
        date: now,
        type: 'Run',
        durationSec: time.length,
        distanceMeters: meters,
        elevationGain: 84,
        averageHr: 145,
        load: 128
      },
      streams: { time, heartrate, distance },
      hrZones: buildHrZonesFromThreshold(170, 188),
      lthr: 170,
      history: [
        run(2, 8, 330, 144),
        run(4, 10, 318, 152),
        run(7, 18, 335, 146),
        run(9, 8, 332, 145),
        run(11, 10, 316, 153),
        run(14, 17, 337, 146),
        run(16, 8, 334, 145),
        run(18, 11, 319, 152),
        run(21, 16, 338, 147),
        run(23, 8, 333, 144),
        run(25, 9, 321, 151),
        run(27.5, 15, 340, 147),
        run(35, 14, 340, 147),
        run(48, 14, 342, 148)
      ],
      next: { title: 'Hill repeats', inDays: 2, weekday: 'Thursday', durationSec: 3300, load: 68 },
      fitness: { ctl: 47, atl: 62 }
    }
  }
}

function newAthlete(): Example {
  const { time, heartrate } = record(
    [
      [600, 120],
      [1800, 142],
      [420, 125]
    ],
    {
      seed: 3,
      jitter: 0.1,
      hr: (value) => value
    }
  )
  return {
    name: 'Priya',
    title: 'Lunch run',
    input: {
      language: 'en',
      distanceUnits: 'Miles',
      timezone: 'America/New_York',
      workout: {
        date: now,
        type: 'Run',
        durationSec: time.length,
        distanceMeters: 7400,
        averageHr: 139,
        elevationGain: 22,
        load: 41
      },
      streams: { time, heartrate },
      hrZones: buildHrZonesFromThreshold(165, 184),
      lthr: 165,
      history: [run(3, 5, 385, 146)],
      isNew: true
    }
  }
}

function strength(): Example {
  return {
    name: 'Tom',
    title: 'Gym: legs and core',
    input: {
      language: 'en',
      timezone: 'Europe/London',
      workout: { date: now, type: 'WeightTraining', durationSec: 3120, averageHr: 112, load: 34 },
      history: [
        ride(2, 90, 62, 168, 134),
        ride(5, 120, 88, 172, 137),
        ride(9, 60, 65, 188, 145),
        ride(13, 150, 104, 170, 138),
        ride(16, 60, 68, 189, 146),
        ride(20, 150, 101, 169, 138),
        ride(23, 60, 63, 185, 146),
        ride(27, 130, 92, 168, 138)
      ],
      next: {
        title: 'Endurance ride',
        inDays: 1,
        weekday: 'Wednesday',
        durationSec: 5400,
        load: 65
      },
      fitness: { ctl: 49, atl: 44 }
    }
  }
}

/** An easy ride by plan that became a hard one, in a week that is already full. */
function tooHard(): Example {
  const { time, values, heartrate } = record(
    [
      [900, 150],
      [1500, 205],
      [300, 110],
      [1500, 232],
      [300, 120],
      [1200, 215],
      [1200, 190],
      [600, 120]
    ],
    { seed: 11, jitter: 0.3, hr: (watts, at) => 92 + watts * 0.27 + at * 0.0022 }
  )
  return {
    name: 'Elena',
    title: 'Coffee ride',
    input: {
      language: 'en',
      timezone: 'Europe/Rome',
      workout: {
        date: now,
        type: 'Ride',
        durationSec: 7500,
        distanceMeters: 62300,
        elevationGain: 640,
        averageWatts: 186,
        normalizedPower: 205,
        averageHr: 151,
        load: 148
      },
      streams: { time, watts: values, heartrate },
      powerZones: buildPowerZonesFromFtp(240),
      hrZones: buildHrZonesFromThreshold(169, 187),
      ftp: 240,
      lthr: 169,
      history: [
        ride(1, 75, 92, 206, 150),
        ride(3, 90, 78, 165, 138),
        ride(5, 120, 118, 184, 142),
        ride(9, 60, 65, 193, 145),
        ride(11, 90, 60, 156, 138),
        ride(13, 120, 96, 160, 141),
        ride(16, 60, 68, 192, 146),
        ride(18, 75, 52, 155, 137),
        ride(20, 120, 91, 162, 141),
        ride(23, 60, 63, 190, 146),
        ride(25, 90, 58, 154, 138),
        ride(27, 130, 102, 161, 142)
      ],
      plan: { durationSec: 7200, load: 80 },
      next: {
        title: '5 × 4 min VO2 max',
        inDays: 1,
        weekday: 'Wednesday',
        durationSec: 4200,
        load: 122
      },
      fitness: { ctl: 52, atl: 81 }
    }
  }
}

function record20(): Example {
  const base = intervals()
  const { time, values, heartrate } = record(
    [
      [1200, 160],
      [300, 230],
      [300, 120],
      [1200, 291],
      [900, 115],
      [600, 125]
    ],
    { seed: 5, hr: (watts) => 90 + watts * 0.3 }
  )
  return {
    name: 'Mara',
    title: '20-minute test',
    input: {
      ...base.input,
      workout: {
        date: now,
        type: 'Ride',
        durationSec: 4500,
        distanceMeters: 37900,
        elevationGain: 220,
        averageWatts: 181,
        normalizedPower: 224,
        averageHr: 144,
        load: 89
      },
      streams: { time, watts: values, heartrate },
      efforts: undefined,
      records: [
        { type: 'POWER_20M', value: 291 },
        { type: 'POWER_10M', value: 296 }
      ],
      plan: { durationSec: 4500, load: 90 }
    }
  }
}

const other = (
  type: string,
  days: number,
  minutes: number,
  load: number | null,
  rest: Partial<WorkoutEmailSession> = {}
): WorkoutEmailSession => ({
  date: daysAgo(days),
  type,
  durationSec: minutes * 60,
  load,
  ...rest
})

/** A pool swim from a watch without heart rate. */
function swim(): Example {
  const session = (days: number, meters: number, per100: number) =>
    other('Swim', days, (meters * per100) / 6000, Math.round(meters / 60), {
      distanceMeters: meters
    })
  return {
    name: 'Ines',
    title: 'Masters swim',
    input: {
      language: 'en',
      timezone: 'Europe/Lisbon',
      workout: { ...session(0, 2600, 112), elevationGain: 0 },
      history: [
        session(3, 2200, 118),
        ride(5, 90, 62, 168, 134),
        session(7, 2400, 117),
        session(10, 2000, 119),
        ride(12, 90, 60, 166, 134),
        session(14, 2500, 120),
        session(17, 2200, 118),
        ride(19, 75, 52, 165, 133),
        session(24, 2400, 121),
        ride(27, 130, 92, 168, 138)
      ],
      plan: { durationSec: 3000 },
      next: { title: 'Endurance ride', inDays: 2, weekday: 'Thursday', durationSec: 5400 },
      fitness: { ctl: 31, atl: 35 }
    }
  }
}

/** A ride typed in by hand: nothing but a duration. */
function manualRide(): Example {
  return {
    name: 'Noah',
    title: 'Spin class',
    input: {
      language: 'en',
      timezone: 'Europe/London',
      workout: { date: now, type: 'Ride', durationSec: 2700, load: null },
      history: [
        ride(3, 90, 62, 168, 134),
        other('Ride', 5, 45, null),
        ride(10, 120, 88, 172, 137),
        ride(16, 60, 68, 189, 146),
        ride(24, 90, 58, 163, 134)
      ],
      next: { title: 'Long ride', inDays: 4, weekday: 'Saturday', durationSec: 9000, load: 110 }
    }
  }
}

/** Lifts bring the metres of climbing, and a low heart rate does not make it an easy day. */
function skiDay(): Example {
  const { time, heartrate } = record(
    Array.from({ length: 24 }, (_, lap): Block[] => [
      [240, 132 - (lap % 3) * 4],
      [480, 92]
    ]).flat(),
    { seed: 13, jitter: 0.08, hr: (value) => value }
  )
  return {
    name: 'Luca',
    title: 'Dolomites with friends',
    input: {
      language: 'en',
      timezone: 'Europe/Rome',
      workout: {
        date: now,
        type: 'AlpineSki',
        durationSec: time.length,
        distanceMeters: 38400,
        elevationGain: 5200,
        averageHr: 108,
        load: 72
      },
      streams: { time, heartrate },
      hrZones: buildHrZonesFromThreshold(170, 188),
      lthr: 170,
      history: [
        run(5, 10, 318, 152),
        run(9, 8, 332, 145),
        run(12, 10, 316, 153),
        run(16, 8, 334, 145),
        run(19, 11, 319, 152),
        run(24, 8, 333, 144)
      ],
      next: { title: 'Tempo run', inDays: 1, weekday: 'Wednesday', durationSec: 3000, load: 61 },
      fitness: { ctl: 29, atl: 33 }
    }
  }
}

/** With heart rate, but without a threshold to read it against. */
function hike(): Example {
  const { time, heartrate } = record(
    [
      [4800, 138],
      [1200, 96],
      [6600, 118]
    ],
    { seed: 17, jitter: 0.1, hr: (value) => value }
  )
  return {
    name: 'Sanne',
    title: 'Ridge trail',
    input: {
      language: 'en',
      timezone: 'Europe/Amsterdam',
      workout: {
        date: now,
        type: 'Hike',
        durationSec: time.length,
        distanceMeters: 13800,
        elevationGain: 780,
        averageHr: 123,
        load: 96,
        isTrimp: true
      },
      streams: { time, heartrate },
      hrZones: [],
      history: [
        other('Hike', 30, 150, 70, { isTrimp: true, distanceMeters: 9600 }),
        other('Hike', 37, 180, 84, { isTrimp: true, distanceMeters: 11200 }),
        other('Hike', 44, 120, 55, { isTrimp: true, distanceMeters: 8000 }),
        other('Hike', 58, 165, 77, { isTrimp: true, distanceMeters: 10100 })
      ]
    }
  }
}

/** A chest strap that stopped after ten minutes, and a distance with a jump of the GPS. */
function brokenRun(): Example {
  const base = easyRun().input
  const { time, heartrate } = base.streams!
  return {
    name: 'Jonas',
    title: 'Evening run',
    input: {
      ...base,
      workout: { ...base.workout, durationSec: 3000, distanceMeters: 94000, load: 52 },
      streams: {
        time: time!.slice(0, 3000),
        heartrate: heartrate!.slice(0, 3000).map((value, second) => (second < 600 ? value : 0))
      }
    }
  }
}

function row(): Example {
  const ftp = 210
  const { time, values, heartrate } = record(
    [
      [600, 130],
      ...Array.from({ length: 5 }, (): Block[] => [
        [240, 212],
        [120, 80]
      ]).flat(),
      [480, 110]
    ],
    { seed: 23, hr: (watts) => 92 + watts * 0.36 }
  )
  const session = (days: number, meters: number, watts: number) =>
    other('Rowing', days, meters / 240, Math.round(meters / 180), {
      distanceMeters: meters,
      averageWatts: watts,
      averageHr: 142
    })
  return {
    name: 'Freya',
    title: '5 × 4 min on the erg',
    input: {
      language: 'en',
      timezone: 'Europe/Copenhagen',
      workout: {
        ...session(0, 11400, 142),
        durationSec: time.length,
        averageHr: 148,
        normalizedPower: 172,
        load: 58
      },
      streams: { time, watts: values, heartrate },
      powerZones: buildPowerZonesFromFtp(ftp),
      hrZones: buildHrZonesFromThreshold(172, 190),
      ftp,
      lthr: 172,
      efforts: [212, 213, 211, 212, 214].map((watts, index) => ({
        seconds: 240,
        watts,
        heartRate: 163 + index
      })),
      history: [
        session(2, 10000, 138),
        session(5, 8000, 145),
        session(9, 12000, 136),
        session(12, 8000, 144),
        session(16, 10000, 137),
        session(20, 8000, 143),
        session(25, 10000, 136)
      ],
      next: { title: 'Steady row', inDays: 1, weekday: 'Wednesday', durationSec: 2700, load: 30 },
      fitness: { ctl: 34, atl: 41 }
    }
  }
}

/** The third demanding day in a row, with more climbing than in weeks. */
function hillyRide(): Example {
  const { time, values, heartrate } = record(
    Array.from({ length: 12 }, (_, lap): Block[] => [
      [480, 228 - (lap % 4) * 6],
      [420, 62]
    ]).flat(),
    { seed: 31, jitter: 0.3, hr: (watts, at) => 104 + watts * 0.16 + at * 0.0008 }
  )
  const hills = (days: number, minutes: number, load: number, climb: number) => ({
    ...ride(days, minutes, load, 160, 134),
    elevationGain: climb
  })
  return {
    name: 'Elena',
    title: 'Three passes',
    input: {
      language: 'en',
      timezone: 'Europe/Rome',
      workout: {
        date: now,
        type: 'Ride',
        durationSec: time.length,
        distanceMeters: 71200,
        elevationGain: 1840,
        averageWatts: 148,
        normalizedPower: 181,
        averageHr: 133,
        load: 142
      },
      streams: { time, watts: values, heartrate },
      powerZones: buildPowerZonesFromFtp(260),
      hrZones: buildHrZonesFromThreshold(169, 187),
      ftp: 260,
      lthr: 169,
      history: [
        hills(1, 150, 124, 900),
        hills(2, 130, 126, 810),
        hills(5, 60, 48, 220),
        hills(9, 120, 88, 640),
        hills(12, 90, 64, 410),
        hills(15, 150, 102, 930),
        hills(18, 60, 45, 250),
        hills(22, 120, 86, 700),
        hills(25, 90, 66, 480),
        hills(37, 90, 60, 390)
      ],
      next: {
        title: 'Rest or easy spin',
        inDays: 1,
        weekday: 'Wednesday',
        durationSec: 2700,
        load: 25
      },
      fitness: { ctl: 48, atl: 76 }
    }
  }
}

/** A steady run on a warm day, on which the heart works harder and harder. */
function warmRun(): Example {
  const { time, values, heartrate } = record([[4500, 300]], {
    jitter: 0.05,
    seed: 41,
    hr: (_, at) => 129 + at * 0.0068
  })
  let meters = 0
  const distance = values.map((value) => Math.round((meters += value / 100) * 10) / 10)
  const base = easyRun().input
  return {
    name: 'Jonas',
    title: 'Steady 13 km',
    input: {
      ...base,
      workout: {
        date: now,
        type: 'Run',
        durationSec: time.length,
        distanceMeters: meters,
        elevationGain: 52,
        averageHr: 144,
        load: 78
      },
      streams: { time, heartrate, distance, speed: values.map((value) => value / 100) },
      plan: { durationSec: 4500, load: 74 }
    }
  }
}

/** A short session with openers in the week of the race. */
function raceWeek(): Example {
  const base = intervals().input
  const { time, values, heartrate } = record(
    [
      [1200, 150],
      ...Array.from({ length: 4 }, (): Block[] => [
        [60, 300],
        [240, 130]
      ]).flat(),
      [600, 135]
    ],
    { seed: 53, hr: (watts) => 88 + watts * 0.27 }
  )
  const isThisWeek = ({ date }: WorkoutEmailSession) => now.getTime() - date.getTime() < 7 * DAY
  return {
    name: 'Mara',
    title: 'Openers',
    input: {
      ...base,
      workout: {
        date: now,
        type: 'Ride',
        durationSec: time.length,
        distanceMeters: 25600,
        averageWatts: 156,
        normalizedPower: 168,
        averageHr: 129,
        load: 34
      },
      streams: { time, watts: values, heartrate },
      efforts: undefined,
      history: base.history.map((entry) =>
        isThisWeek(entry) ? { ...entry, durationSec: 2700, distanceMeters: 22500, load: 36 } : entry
      ),
      plan: { durationSec: 3000, load: 35 },
      next: { title: 'Easy spin', inDays: 2, weekday: 'Thursday', durationSec: 2400, load: 24 },
      event: { title: 'Lake Loop Gran Fondo', inDays: 5 },
      fitness: { ctl: 57, atl: 43 }
    }
  }
}

export const workoutEmailExamples: Record<string, () => Example> = {
  intervals,
  'personal-best': record20,
  'long-run': easyRun,
  'too-hard': tooHard,
  'new-athlete': newAthlete,
  strength,
  swim,
  row,
  'ski-day': skiDay,
  hike,
  'manual-ride': manualRide,
  'broken-sensors': brokenRun,
  'hilly-ride': hillyRide,
  'warm-run': warmRun,
  'race-week': raceWeek
}
