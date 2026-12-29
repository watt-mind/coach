import { describe, expect, it } from 'vitest'

import { serializeCanonicalForIntervals } from '../../../../server/utils/canonical-workout-serializer'
import { WorkoutParser } from '../../../../server/utils/workout-parser'

const parse = (type: string, text: string): any[] =>
  WorkoutParser.parseIntervalsICU(text, { workoutType: type })
const write = (type: string, steps: any[]) =>
  serializeCanonicalForIntervals({
    title: 'x',
    description: '',
    type,
    structure: { steps },
    workout: { type } as any,
    exactTargets: true
  })

/** The steps of a workout in short: "400m 4 | R 200m 2.7778", with the send-off behind "@". */
const short = (steps: any[]): string =>
  steps
    .map((step) => {
      if (step.steps) return `${step.reps}(${short(step.steps)})`
      const target = step.power ?? step.pace ?? step.heartRate ?? (step.rpe && { value: step.rpe })
      return [
        step.type === 'Rest' ? 'R' : '',
        step.distance ? `${step.distance}m` : '',
        step.durationSeconds ? `${step.durationSeconds}s` : '',
        target?.value ?? '',
        step.cadence ? `${step.cadence}rpm` : '',
        step.sendoffSeconds ? `@${step.sendoffSeconds}` : '',
        step.name && step.name !== 'Rest' ? `"${step.name}"` : ''
      ]
        .filter(Boolean)
        .join(' ')
    })
    .join(' | ')

/** The same line alone, as a set, and inside one and two repeats. */
const placed = (line: string, expected: string): Array<[string, string]> => [
  [`- ${line}`, expected],
  [`- 4x ${line}`, `4(${expected})`],
  [`4x\n  - ${line}`, `4(${expected})`],
  [`2x\n  3x\n    - ${line}`, `2(3(${expected}))`]
]

const placedIn = (type: string, line: string) =>
  placed(line, '').map(([text]) => [type, text] as const)

const everywhere: Array<[string, string, string]> = [
  // The send-off of a swim, in front of its target and behind it
  ['Swim', '100m on 2:00 1:40/100m', '100m 1 @120'],
  ['Swim', '100m 1:40/100m on 2:00', '100m 1 @120'],
  ['Swim', '100m Easy on 2:00 at 1:40/100m Pace', '100m 1 @120 "Easy"'],
  ['Swim', '100m (on 2:00) RPE 7', '100m 7 @120'],
  ['Swim', '100m every 90s RPE 6', '100m 6 @90'],
  ['Swim', '100m 2:00 send-off 1:40/100m [stroke: Kick]', '100m 1 @120'],
  ['Swim', '100m on 2:00 rest 10s 1:40/100m', '100m 1 @120 | R 10s'],
  // A rest and its own target
  ['Swim', '100m rest 10s 1:40/100m', '100m 1 | R 10s'],
  ['Swim', '100m hard (rest 50m at 2:30/100m)', '100m "hard" | R 50m 0.6667'],
  ['Run', '400m hard (recovery 200m at 6:00/km)', '400m "hard" | R 200m 2.7778'],
  ['Run', '400m (recovery 200m at 6:00/km) 4:00/km', '400m 4.1667 | R 200m 2.7778'],
  ['Run', '400m 4:00/km (recovery 200m at 6:00/km)', '400m 4.1667 | R 200m 2.7778'],
  ['Run', '400m 4:00/km recovery 200m at 6:00/km', '400m 4.1667 | R 200m 2.7778'],
  ['Run', '400m (recovery 200m) at 4:00/km', '400m 4.1667 | R 200m'],
  ['Run', '400m rest 90s 4:00/km', '400m 4.1667 | R 90s'],
  ['Run', '400m hard (200m recovery jog)', '400m "hard" | R 200m "jog"'],
  ['Ride', '5m hard (rest 1m (50%))', '300s "hard" | R 60s 0.5'],
  ['Ride', '5m hard (rest 1m 60rpm)', '300s "hard" | R 60s 60rpm'],
  ['Ride', '5m rest 1m 110%', '300s 1.1 | R 60s'],
  ['Ride', '5m rest 1m 50%', '300s | R 60s 0.5'],
  ['Rowing', '500m hard (rest 2m at 3:00/500m)', '500m "hard" | R 120s 2.7778'],
  // The words of a rest: around its length, with and without brackets or a target
  ['Swim', '100m hard (rest 50m easy)', '100m "hard" | R 50m "easy"'],
  ['Swim', '100m 1:40/100m (recovery 50m easy)', '100m 1 | R 50m "easy"'],
  ['Swim', '100m 1:40/100m recovery 50m easy', '100m 1 | R 50m "easy"'],
  ['Swim', '100m (rest 50m easy) 1:40/100m', '100m 1 | R 50m "easy"'],
  ['Swim', '100m hard (50m easy recovery)', '100m "hard" | R 50m "easy"'],
  ['Swim', '100m hard (rest, 50m kick)', '100m "hard" | R 50m "Recovery kick"'],
  ['Swim', '100m on 2:00 (rest 50m easy)', '100m @120 | R 50m "easy"'],
  ['Swim', '100m on 2:00 rest 50m easy', '100m @120 | R 50m "easy"'],
  ['Swim', '100m 20s rest free', '100m "free" | R 20s'],
  ['Run', '400m rest 90s easy', '400m | R 90s "easy"'],
  ['Run', '400m full recovery 90s 4:00/km', '400m 4.1667 "full" | R 90s'],
  ['Run', '400m 4:00/km jog recovery 200m 6:00/km', '400m 4.1667 | R 200m 2.7778 "jog"'],
  // Without one of its own, the work takes a target that no recovery has
  ['Ride', '8m with 2m easy recovery 95%', '480s 0.95 | R 120s "easy"'],
  ['Ride', '8m easy recovery 2m 105%', '480s 1.05 | R 120s "easy"'],
  ['Ride', '8m 95% with 2m easy recovery 55%', '480s 0.95 | R 120s 0.55 "easy"'],
  ['Run', '400m hard recovery jog 200m', '400m "hard" | R 200m "jog"'],
  ['Run', '400m 4:00/km with 2m of recovery', '400m 4.1667 | R 120s'],
  ['Run', '400m (full recovery 3m) 4:00/km', '400m 4.1667 | R 180s "Recovery full"'],
  ['Run', '400m hard 200m recovery walk', '400m "hard" | R 200m "Recovery walk"'],
  ['Ride', '5m 110% (55% recovery 3m)', '300s 1.1 | R 180s 0.55'],
  ['Ride', '5m 110% rest 1:30 easy', '300s 1.1 | R 90s "easy"'],
  ['Ride', '1h (30m recovery) 80%', '3600s 0.8 | R 1800s'],
  ['Rowing', '500m 2:00/500m (rest 250m easy)', '500m 4.1667 | R 250m "easy"']
]

/** The cue of a recovery and its target, in every order that is read (CW-1633). */
const recoveries = (
  [
    ['Run', '400m', '200m', 'jog', 'at 6:00/km', '2.7778 "jog"'],
    ['Run', '400m', '200m', 'jog', '70% HR', '0.7 "jog"'],
    ['Run', '400m', '200m', 'easy', '140bpm', '140 "easy"'],
    ['Ride', '5m', '1m', 'spin', 'at 120W', '120 "Recovery spin"'],
    ['Ride', '5m', '1m', 'easy', '60%', '0.6 "easy"'],
    ['Ride', '5m', '1m', 'spin', '60rpm', '60rpm "Recovery spin"'],
    ['Ride', '5m', '1m', 'easy', '60rpm', '60rpm "easy"']
  ] as const
).flatMap(([type, work, length, cue, target, read]) =>
  [
    `recovery ${cue} ${length} ${target}`,
    `recovery ${length} ${cue} ${target}`,
    `recovery ${length} ${target} ${cue}`,
    `${length} recovery ${cue} ${target}`,
    `${length} ${cue} recovery ${target}`,
    `${length} recovery ${target} ${cue}`,
    `${cue} recovery ${length} ${target}`,
    `${cue} ${length} recovery ${target}`
  ].map((rest): [string, string, string] => {
    const amount = (text: string) => (type === 'Ride' ? `${parseInt(text) * 60}s` : text)
    return [type, `${work} hard ${rest}`, `${amount(work)} "hard" | R ${amount(length)} ${read}`]
  })
)

const ordersOf = (parts: string[]): string[][] =>
  parts.length < 2
    ? [parts]
    : parts.flatMap((part, index) =>
        ordersOf(parts.filter((_, other) => other !== index)).map((rest) => [part, ...rest])
      )

/**
 * A target that no recovery has belongs to the work, in every order of the words. It has to stand
 * next to the length of the work or behind both; anywhere else the line is refused.
 */
const hardTargets = (
  [
    ['Ride', '8m', '2m', 'easy', '95%', '480s 0.95 | R 120s "easy"'],
    ['Ride', '8m hard', '2m', 'spin', '95%', '480s 0.95 "hard" | R 120s "Recovery spin"'],
    ['Ride', '8m', '2m', 'easy', '95% LTHR', '480s 0.95 | R 120s "easy"'],
    ['Run', '400m', '200m', 'jog', '95% HR', '400m 0.95 | R 200m "jog"'],
    ['Run', '400m', '200m', 'easy', '105% Pace', '400m 1.05 | R 200m "easy"'],
    ['Run', '400m', '200m', 'jog', 'Z4 Pace', '400m 4 | R 200m "jog"']
  ] as const
).flatMap(([type, work, length, cue, target, expected]) =>
  ordersOf([cue, 'recovery', length, target]).map((words) => ({
    type: type as string,
    line: `${work} ${words.join(' ')}`,
    expected: expected as string,
    isRead:
      words.indexOf(target) > Math.max(words.indexOf(length), words.indexOf('recovery')) ||
      words.indexOf(target) < Math.min(words.indexOf(length), words.indexOf('recovery'))
  }))
)

it.each(
  hardTargets
    .filter(({ isRead }) => !isRead)
    .flatMap(({ type, line }) => placedIn(type, line))
    // In a set, "8m recovery 95% 2m" is a rest in front of its work
    .filter(([, text]) => !/^- 4x \d+m recovery/.test(text))
)('refuses a hard target between the words of the recovery, %s %j', (type, text) => {
  expect(WorkoutParser.findUnreadIntervalLines(text, { workoutType: type })).toHaveLength(1)
})

// A share of the threshold pace cannot be written without the athlete's settings.
it.each(
  hardTargets
    .filter(({ isRead, line }) => isRead && line.includes('Pace'))
    .flatMap(({ type, line, expected }) =>
      placed(line, expected).map(([text, steps]) => [type, text, steps] as const)
    )
)('gives a hard pace to the work, %s %j', (type, text, expected) => {
  expect(short(parse(type, text))).toBe(expected)
  expect(WorkoutParser.findUnreadIntervalLines(text, { workoutType: type })).toEqual([])
})

it('still reads a rest in front of its work, and a recovery ride with a target', () => {
  const unread = (text: string) =>
    WorkoutParser.findUnreadIntervalLines(text, { workoutType: 'Ride' })
  expect(unread('- 4x 90s rest 110% 4m')).toEqual([])
  expect(unread('- 4x 2m rest easy 30s 150%')).toEqual([])
  expect(unread('- 4x 2m rest 150% 30s')).toEqual([])
  expect(unread('- 1h 30m recovery 95%')).toEqual([])
})

it('reads the text of a hard step whose name tells of a rest (CW-1633)', () => {
  for (const name of [
    'Recovery after 15 min',
    '15 min rest day',
    'Recover for 2h',
    'No rest, 3x5m surge',
    'Rest 1h30 between'
  ]) {
    for (const target of [
      { value: 0.95, units: '%' },
      { value: 4, units: 'power_zone' }
    ]) {
      const text = write('Ride', [{ type: 'Active', name, durationSeconds: 300, power: target }])
      expect(WorkoutParser.findUnreadIntervalLines(text, { workoutType: 'Ride' }), text).toEqual([])
      expect(parse('Ride', text), text).toMatchObject([{ durationSeconds: 300, power: target }])
    }
  }
})

it('leaves the easy target of a recovery with a hard one behind it (CW-1633)', () => {
  const [work] = parse('Ride', '- 4x 8m 2m easy recovery 95% 50%')[0].steps
  expect(work.power).toMatchObject({ value: 0.95 })
})

/** With the target in front of the length, the line is refused rather than guessed at. */
it.each(['jog at 6:00/km 200m', 'at 6:00/km jog 200m', 'at 6:00/km 200m jog'])(
  'refuses a recovery written as %j',
  (rest) => {
    const text = `- 4x 400m hard recovery ${rest}`
    expect(WorkoutParser.findUnreadIntervalLines(text, { workoutType: 'Run' })).toEqual([1])
  }
)

/** A hard target behind a recovery without brackets is that of the work, on either side of a cue. */
const targetsBehind = (
  [
    ['Ride', '8m', '2m', 'easy', '95%', '480s 0.95 | R 120s "easy"'],
    ['Ride', '8m hard', '2m', 'easy', 'at 105%', '480s 1.05 "hard" | R 120s "easy"'],
    ['Ride', '30s', '30s', 'easy', '200%', '30s 2 | R 30s "easy"'],
    ['Ride', '8m', '2m', 'jog', '95% LTHR', '480s 0.95 | R 120s "jog"'],
    ['Ride', '8m', '2m', 'easy', 'Z4', '480s 4 | R 120s "easy"'],
    ['Ride', '8m', '2m', 'easy', 'RPE 8', '480s 8 | R 120s "easy"'],
    ['Run', '400m', '200m', 'walk', '95% HR', '400m 0.95 | R 200m "Recovery walk"'],
    // An easy target stays with its recovery
    ['Ride', '8m hard', '2m', 'easy', '50%', '480s "hard" | R 120s 0.5 "easy"'],
    ['Ride', '8m hard', '2m', 'easy', 'Z1', '480s "hard" | R 120s 1 "easy"'],
    ['Run', '400m hard', '200m', 'jog', '6:00/km', '400m "hard" | R 200m 2.7778 "jog"']
  ] as const
).flatMap(([type, work, length, cue, target, expected]) =>
  [`with ${length} recovery`, `recovery ${length}`].flatMap((rest) =>
    [`${cue} ${target}`, `${target} ${cue}`].map((words): [string, string, string] => [
      type,
      `${work} ${rest} ${words}`,
      expected
    ])
  )
)

// A share of the threshold pace cannot be written without the athlete's settings.
it.each([
  ['105% Pace', '1.05'],
  ['Z4 Pace', '4']
])('gives a hard pace of %s to the work', (target, value) => {
  for (const words of [`easy ${target}`, `${target} easy`]) {
    const line = `- 4x 400m with 200m recovery ${words}`
    expect(short(parse('Run', line)), line).toBe(`4(400m ${value} | R 200m "easy")`)
  }
})

it('keeps the form of a hard target, and all cues of the recovery (CW-1633)', () => {
  const read = (rest: string) => parse('Ride', `- 4x 8m with 2m recovery ${rest}`)[0].steps
  const power = (start: number, end: number, ramp: boolean) => ({
    range: { start, end },
    ramp,
    units: '%'
  })
  for (const [words, expected] of [
    ['ramp 85-95%', power(0.85, 0.95, true)],
    ['95%-105%', power(0.95, 1.05, false)]
  ] as const) {
    for (const rest of [`easy ${words}`, `${words} easy`]) {
      const [work, recovery] = read(rest)
      expect(work, rest).toMatchObject({ type: 'Active', power: expected })
      expect(work.name, rest).toBeFalsy()
      expect(recovery, rest).toMatchObject({ type: 'Rest', name: 'easy' })
      expect(recovery.power, rest).toBeUndefined()
    }
  }
  expect(short(read('95% off'))).toBe('480s 0.95 | R 120s "off"')
  expect(short(read('off 95%'))).toBe('480s 0.95 | R 120s "off"')
  expect(short(read('walk/jog 95%'))).toBe('480s 0.95 | R 120s "Recovery walk/jog"')
})

it('leaves a range that starts easy with the recovery (CW-1633)', () => {
  for (const range of ['50-85%', 'Z1-Z3', '60-90% HR']) {
    for (const words of [`easy ${range}`, `${range} easy`]) {
      const [work, recovery] = parse('Ride', `- 4x 8m hard with 2m recovery ${words}`)[0].steps
      expect(work.power ?? work.heartRate, words).toBeUndefined()
      expect((recovery.power ?? recovery.heartRate).range, words).toBeDefined()
    }
  }
})

it('leaves a hard target in brackets with the recovery', () => {
  const read = (line: string) => short(parse('Ride', `- 4x ${line}`))
  expect(read('8m hard (2m recovery easy 95%)')).toBe('4(480s "hard" | R 120s 0.95 "easy")')
  expect(read('8m hard 2m recovery (easy 95%)')).toBe('4(480s "hard" | R 120s 0.95 "easy")')
})

const lines: Array<[string, string, string]> = [
  // Two rests behind one another
  ['Ride', '- 5m 100% rest 1m 50%\n- 1m recovery 40%', '300s 1 | R 60s 0.5 | R 60s 0.4 "recovery"'],
  ['Ride', '- 5m 100% rest 1m 50%\n- Rest 1m 50%', '300s 1 | R 60s 0.5'],
  ['Ride', '- 5m 100% rest 1m 50%\n- Rest 1m', '300s 1 | R 60s 0.5'],
  ['Ride', '- 5m 100% rest 1m\n- 1m recovery 40%', '300s 1 | R 60s 0.4 "recovery"'],
  ['Ride', '- 5m 100% rest 1m\n- Rest 1m', '300s 1 | R 60s'],
  ['Ride', '- 5m 100% rest 1m\n- Rest 1m\n- Rest 1m', '300s 1 | R 60s | R 60s'],
  ['Ride', '- 5m 100% rest 1m\n- Rest 2m', '300s 1 | R 60s | R 120s'],
  ['Ride', '4x\n  - 5m 100% rest 1m 50%\n  - 1m 40%', '4(300s 1 | R 60s 0.5 | R 60s 0.4)'],
  ['Run', '- 400m 4:00/km rest 1m Z1 HR\n- Rest 1m Z2 HR', '400m 4.1667 | R 60s 1 | R 60s 2'],
  ['Swim', '- 100m 1:40/100m rest 20s\n- Rest 20s', '100m 1 | R 20s'],
  // Words of a name, which are a send-off only in a repeat
  ['Swim', '- 100m on 2:00 Fast', '100m "on 2:00 Fast"'],
  ['Swim', '4x\n  - 100m on 2:00 Fast', '4(100m @120 "Fast")'],
  ['Swim', '4x\n  - Build on 2:00 100m', '4(100m "Build on 2:00")'],
  ['Swim', '4x\n  - 100m on 2:00 pace', '4(100m "on 2:00")']
]

it.each([
  ['Ride', '45m easy recovery 60%', 'R 2700s 0.6 "easy recovery"'],
  ['Run', '4x recovery jog 200m', '4(R 200m "recovery jog")'],
  ['Run', '10m recovery from 2h', 'R 7800s "recovery from"'],
  // A rest in front of the work it belongs to
  ['Run', '4x rest 90s easy 400m hard', '4(400m "hard" | R 90s "easy")'],
  ['Ride', '4x rest 90s walk 4m 110%', '4(240s 1.1 | R 90s "Recovery walk")']
])('tells a rest from the name and the work of a line, %s %j', (type, line, expected) => {
  expect(short(parse(type, `- ${line}`))).toBe(expected)
})

it('refuses a swim whose rest has two lengths', () => {
  const unread = (text: string) =>
    WorkoutParser.findUnreadIntervalLines(text, { workoutType: 'Swim' })
  expect(unread('- 100m hard (rest 50m easy 30s)')).toEqual([1])
  expect(unread('- 100m hard (rest 50m easy)')).toEqual([])
})

it.each(['Main set rest easy 1:00', 'Main set 0:45 easy recovery'])(
  'keeps a rest in the name of a swim there: %s',
  (name) => {
    const written = write('Swim', [{ type: 'Active', distance: 100, name }])
    expect(short(parse('Swim', written))).toBe(`100m "${name}"`)
    expect(write('Swim', parse('Swim', written))).toBe(written)
  }
)

describe('the text of planned steps', () => {
  const cases = [
    ...[
      ...everywhere,
      ...recoveries,
      ...targetsBehind,
      ...hardTargets
        .filter(({ isRead, line }) => isRead && !line.includes('Pace'))
        .map(({ type, line, expected }) => [type, line, expected] as const)
    ].flatMap(([type, line, expected]) =>
      placed(line, expected).map(([text, steps]) => [type, text, steps] as const)
    ),
    ...lines
  ]

  it.each(cases)('%s %j', (type, text, expected) => {
    const steps = parse(type, text)
    expect(short(steps)).toBe(expected)
    expect(WorkoutParser.findUnreadIntervalLines(text, { workoutType: type })).toEqual([])
    const written = write(type, steps)
    const again = parse(type, written)
    expect(short(again), written).toBe(expected)
    expect(write(type, again)).toBe(written)
  })

  const names = ['Easy on 1:00', 'on 2:00', '2:00 send-off', 'Easy (on 1:30)', 's/o 1:45 drill']
  it.each(
    names.flatMap((name) =>
      [{}, { pace: { value: 1, units: 'm/s' } }, { rpe: 7 }].flatMap((target) =>
        [{}, { sendoffSeconds: 130 }].map((sendoff) => ({ name, ...target, ...sendoff }))
      )
    )
  )('keeps a send-off in the name of a swim there: %j', (fields) => {
    const step = { type: 'Active', distance: 100, ...fields }
    for (const steps of [[step], [{ type: 'Active', reps: 4, steps: [step] }]]) {
      const written = write('Swim', steps)
      const again = parse('Swim', written)
      const [read] = again[0].steps ?? again
      expect(read, written).toMatchObject({ name: step.name, distance: 100 })
      expect(read.sendoffSeconds).toBe((step as any).sendoffSeconds)
      expect(write('Swim', again)).toBe(written)
    }
  })
})
