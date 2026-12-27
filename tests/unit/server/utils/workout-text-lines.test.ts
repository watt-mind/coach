import { describe, expect, it } from 'vitest'
import { WorkoutParser } from '../../../../server/utils/workout-parser'
import { editedDescription } from '../../../../server/utils/workout-text-description'

const unread = (text: string, options = {}) =>
  WorkoutParser.findUnreadIntervalLines(text, { workoutType: 'Ride', ...options })

describe('lines of the text editor that cannot be read', () => {
  it('names an interval without a dash by its line', () => {
    expect(unread('- 10m 60%\n20m 90%\n- 5m 50%')).toEqual([2])
    expect(unread('Warmup\n- 10m 60%\n\nMain Set\n20m 90%\n4x5m 95%\n- 5m 50%')).toEqual([5, 6])
  })

  it.each([
    '20m 90%',
    '20 min @ 90% FTP',
    '• 20m 90%',
    '3x10min 95%',
    '5km 4:30/km',
    '45 minutes easy',
    'Threshold 20m 90%',
    '20:00 200w',
    "5' Z4",
    '- 20 minutes 90%',
    '- 4x5min 90%'
  ])('refuses "%s"', (line) => {
    expect(unread(`- 10m 60%\n${line}`)).toEqual([2])
  })

  it.each([
    'Bring water',
    'Drink every 15 min',
    'Take a gel 20 minutes before the start',
    'Stay in Z2',
    'Total 60 min',
    '20 min at 90% feels hard, so pace yourself well',
    'Meet at 18:30',
    'Main Set',
    '4x',
    '- Relax',
    '- Easy 5:00/km',
    '- 1h15m Z2',
    '- 1.5km 90%',
    '- 4x5m 90%'
  ])('allows "%s"', (line) => {
    expect(unread(`${line}\n- 10m 60%`)).toEqual([])
  })

  it('allows a description that was there before, but only above the steps', () => {
    const knownText = 'Focus\n3x10min @ 95% FTP'
    expect(unread(`${knownText}\n\n- 10m 60%`, { knownText })).toEqual([])
    expect(unread(`- 10m 60%\n3x10min @ 95% FTP`, { knownText })).toEqual([2])
  })
})

describe('a description line that looks like an interval', () => {
  const options = { knownText: 'Bring water\n60 min easy', savesFreeText: true }

  it('can be changed where the description is saved', () => {
    expect(unread('Bring water\n75 min easy\n\n- 10m 60%', options)).toEqual([])
    expect(
      unread('Bring water\n75 min easy\n\n- 10m 60%', { ...options, savesFreeText: false })
    ).toEqual([2])
  })

  it('does not hide a step that lacks its dash', () => {
    expect(unread('Bring water\n60 min easy\n20m 90%\n- 10m 60%', options)).toEqual([3])
    expect(unread('Bring water\n75 min easy\n20m 90%\n- 10m 60%', options)).toEqual([3])
    expect(unread('Bring water\n- 10m 60%\n20m 90%', options)).toEqual([3])
  })
})

describe('the description edited in the text editor', () => {
  const steps = 'Warmup\n- 10m 60%\n\nMain Set\n4x\n  - 5m 90%\n'
  const edit = (description: string | null, opened: string, text: string) =>
    editedDescription(description, `${opened}\n\n${steps}`, `${text}\n\n${steps}`)

  it('is saved without the step lines', () => {
    expect(edit('Bring water', 'Bring water', 'Bring two bottles')).toEqual({
      description: 'Bring two bottles'
    })
    expect(edit('Bring water', 'Bring water', '')).toEqual({ description: '' })
    expect(edit(null, '', 'Bring water')).toEqual({ description: 'Bring water' })
  })

  it('is no edit when only the steps changed', () => {
    const opened = `Bring water\n\n${steps}`
    expect(editedDescription('Bring water', opened, 'Bring water\n- 20m 60%')).toBeUndefined()
    // Edited elsewhere meanwhile, but not here.
    expect(editedDescription('Bring food', opened, 'Bring water\n- 20m 60%')).toBeUndefined()
  })

  it('keeps the lines that the editor does not show', () => {
    const description = 'Focus:\n- relax\n\nBring water\nHave fun'
    expect(
      edit(description, 'Focus:\nBring water\nHave fun', 'Focus:\nBring food\nBring gels\nHave fun')
    ).toEqual({ description: 'Focus:\n- relax\n\nBring food\nBring gels\nHave fun' })
  })

  it('tells when the description was changed elsewhere as well', () => {
    expect(edit('Bring food', 'Bring water', 'Bring two bottles')).toBe('changed')
  })

  it('is added to when the editor opened without steps and did not show it', () => {
    expect(editedDescription('Bring water', '', '- 10m 60%')).toBeUndefined()
    expect(editedDescription('Bring water', '', 'Have fun\n- 10m 60%')).toEqual({
      description: 'Bring water\nHave fun'
    })
  })
})

describe('two targets on a line', () => {
  const step = (line: string, workoutType = 'Ride') =>
    WorkoutParser.parseIntervalsICU(line, { workoutType })[0]!

  it.each(['- 10m 80% FTP 90% HR', '- 10m 90% HR 80% FTP', '- 10m 80% 90% HR'])(
    'keeps both of %s',
    (line) => {
      expect(step(line)).toMatchObject({
        power: { value: 0.8, units: '%' },
        heartRate: { value: 0.9, units: 'HR' }
      })
    }
  )

  it('keeps a heart rate and a pace', () => {
    expect(step('- 10m 60-70% LTHR 80-90% Pace', 'Run')).toMatchObject({
      heartRate: { range: { start: 0.6, end: 0.7 }, units: 'LTHR' },
      pace: { range: { start: 0.8, end: 0.9 }, units: 'Pace' }
    })
  })

  it.each(['- 10m HR 85% FTP 90%', '- 10m @ 90% FTP, HR 85%', '- 10m HR: 85%, FTP: 90%'])(
    'reads the labels in front of the shares in %s',
    (line) => {
      expect(step(line)).toMatchObject({
        power: { value: 0.9, units: '%' },
        heartRate: { value: 0.85, units: 'HR' }
      })
    }
  )

  it('keeps the whole second range when both of its ends have a sign', () => {
    const { name, heartRate } = step('- 10m Tempo 80%-90% FTP 75.5%-80.5% LTHR')
    expect(heartRate).toEqual({ range: { start: 0.76, end: 0.81 }, ramp: false, units: 'LTHR' })
    expect(name).toBe('Tempo FTP')
  })

  it('refuses watts per kilo next to another target, but not as an explanation', () => {
    expect(unread('- 10m 5W/kg 150bpm')).toEqual([1])
    expect(unread('- 10m 200w (3 W/kg)')).toEqual([])
  })
})
