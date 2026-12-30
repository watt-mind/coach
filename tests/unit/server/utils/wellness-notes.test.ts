import { describe, expect, it } from 'vitest'

import { isHarmlessNote } from '../../../../server/utils/wellness-notes'

describe('isHarmlessNote (CW-1635)', () => {
  it.each([
    'good',
    'fine',
    'Feeling good.',
    'mild',
    'slight tightness',
    'minor niggle',
    'No injury',
    'Not sick',
    'no longer injured',
    'injury_free',
    'Injury prevention',
    'Recovered from illness',
    'recovered, no pain',
    'gut',
    'leichter Muskelkater',
    'ausgeheilt',
    'léger',
    'guéri',
    'recuperado',
    'leve',
    'guarito',
    'hersteld',
    'enyhe',
    'gyógyult'
  ])('takes "%s" as no complaint', (note) => expect(isHarmlessNote(note)).toBe(true))

  it.each([
    'Injured',
    'Sick',
    '3',
    'left knee',
    'torn calf',
    'mild concussion',
    'slight chest tightness',
    'minor calf strain',
    'slightly sick',
    'very sore knee',
    "sore, can't walk",
    'not recovered from injury',
    'not recovered',
    'not good',
    'almost recovered',
    'recovered, but the shin hurts',
    'recovering from injury',
    'No running, calf is torn',
    'not good at all, knee is swollen',
    'noch nicht verheilt',
    'leichte Zerrung',
    'pas encore guéri',
    'Knieschmerzen'
  ])('takes "%s" as a complaint', (note) => expect(isHarmlessNote(note)).toBe(false))
})
