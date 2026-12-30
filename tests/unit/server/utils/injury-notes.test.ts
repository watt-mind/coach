import { describe, expect, it } from 'vitest'

import { deniesInjury, namesInjury } from '../../../../server/utils/injury-notes'
import { withConfirmation } from '../../../../server/utils/chat/uncertain-changes'

const notes = (text: string) =>
  text
    .split('|')
    .map((note) => note.trim())
    .filter(Boolean)

describe('deniesInjury (CW-1650)', () => {
  it.each(
    notes(`none | No complaints | no concerns | no soreness | no niggles | no aches or pains
      | no new injuries | no known injuries | No active injury | no injuries at this time
      | no injuries, feeling great | no injury, no illness | no injury/pain | nothing new
      | nothing serious | none reported | None known | none 👍 | not applicable | no longer injured
      | keine | keine Probleme | keine aktuellen Verletzungen | keine Verletzung vorhanden
      | keine bekannt | derzeit keine | aucun problème | aucune gêne | aucune blessure aujourd'hui
      | RAS | ninguno | ninguna molestia | ningún problema | no tengo lesiones | nada que reportar
      | nessuno | nessuna lesione | nessun problema | nessun fastidio | geen klachten | geen letsel
      | geen last | nee hoor | nem fáj | nem sérültem meg | nincs panasz | nincs semmi | nincsen
      | nincs jelenleg | нет жалоб | нет болей | травм нет | нету | なし。 | 特にありません
      | 怪我はありません | 問題なし | 没有不适 | 暂无 | 没有。`)
  )('"%s"', (note) => expect(deniesInjury(note)).toBe(true))

  it.each(
    notes(`not healed | not recovered from injury | No running, calf is torn | not good | no change
      | no better | not yet healed | no pain at rest, hurts running | no pain today but knee swollen
      | no - knee pain | Not sick - injured | Not injured and sick | not injured sick | no injury, sick
      | hurt not better | no power in left leg | nicht verheilt | keine Besserung | noch nicht gesund
      | non guarito | pas guéri | nem gyógyult | nincs jobban | не прошло | 没有好转 | 治っていない
      | no sleep due to pain | feeling fine | good`)
  )('not "%s"', (note) => expect(deniesInjury(note)).toBe(false))
})

describe('namesInjury (CW-1650)', () => {
  it.each(
    notes(`stress fracture in my shin | knee pain, had to stop | can't walk, bone pain | torn calf
      | No sleep, knee pain | Knieschmerzen seit gestern | mal au genou | me duele la rodilla
      | fáj a térdem | dolore al ginocchio | kniepijn | болит колено | 膝が痛い | 膝盖疼`)
  )('"%s"', (note) => expect(namesInjury(note)).toBe(true))

  it.each(
    notes(`Slept well, legs feel good | No pain today | pain free | none | ohne Schmerzen
      | schmerzfrei | easy ride with friends | sin dolor | nem fáj | 痛みなし | 没有疼痛`)
  )('not "%s"', (note) => expect(namesInjury(note)).toBe(false))
})

it('adds the confirmation of a saved change once', () => {
  expect(withConfirmation('Hi', 'Saved.')).toBe('Hi\n\nSaved.')
  expect(withConfirmation('Hi\n\nSaved.', 'Saved.')).toBe('Hi\n\nSaved.')
  expect(withConfirmation(' ', 'Saved.')).toBe('Saved.')
})
