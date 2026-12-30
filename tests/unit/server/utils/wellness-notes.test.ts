import { describe, expect, it } from 'vitest'

import { isHarmlessNote } from '../../../../server/utils/wellness-notes'

const notes = (text: string) =>
  text
    .split('|')
    .map((note) => note.trim())
    .filter(Boolean)

describe('isHarmlessNote (CW-1635)', () => {
  it.each(
    notes(`good | fine | Feeling good. | I'm fine | mild | slight tightness | minor niggle | DOMS
      | tight left calf | No injury | Not sick | no longer injured | Not injured anymore
      | No illness or injury | injury_free | Injury prevention | prehab | Recovered from illness
      | Fully recovered from injury | recovered, no pain | gut | gesund | wieder gesund
      | leichter Muskelkater | ausgeheilt | keine Schmerzen | Verletzungsprävention | léger | guéri
      | ça va | recuperado | leve | guarito | hersteld | lichte spierpijn | enyhe izomláz | gyógyult
      | jól`)
  )('takes "%s" as no complaint', (note) => expect(isHarmlessNote(note)).toBe(true))

  it.each(
    notes(`Injured | Sick | 3 | left knee | torn calf | mild concussion | slight chest tightness
      | minor calf strain | slightly sick | Mild achilles tendinitis | Minor hamstring pull
      | tight hamstring, pulled it | Tight calf, painful when running | sore knee | Slight knee pain
      | Minor meniscus damage | minor knee injury | mild pneumonia | mild palpitations
      | stiff knee | sore, can't walk | not recovered from injury | not recovered | not good
      | almost recovered | partially recovered | Mostly recovered | 80% recovered | recovered badly
      | recovering from injury | recovered, but the shin hurts | Recovered from flu, now knee pain
      | Recovered from injury then sick again | healed ankle, new calf pain | needs to be healed
      | No running, calf is torn | not good at all, knee is swollen | calf, prehab only
      | Injury prevention failed | Knee injury, prehab only | noch nicht verheilt | halb geheilt
      | leichte Zerrung | leichter Muskelfaserriss | leichter Ermüdungsbruch
      | leichte Lungenentzündung | Knieschmerzen | pas encore guéri | partiellement guéri
      | légère tendinite | lesión leve de menisco | leve conmoción | medio recuperado
      | lieve stiramento | lichte hersenschudding | enyhe húzódás | részben gyógyult
      | Not sick - injured | No injury -sick | Not injured and sick | not sick now hurt
      | Nicht krank - verletzt | pas malade - blessé | nem beteg - sérült | Minor left calf
      | leichte Wade | No new symptoms`)
  )('takes "%s" as a complaint', (note) => expect(isHarmlessNote(note)).toBe(false))

  it('takes a second line as a complaint', () => {
    expect(isHarmlessNote('No injury\nSick')).toBe(false)
    expect(isHarmlessNote('good\n')).toBe(true)
  })
})
